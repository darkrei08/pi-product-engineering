import { registerWorkflowExtension } from "pi-extensible-workflows";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Section 1 of docs/apel/lifecycle-contracts.md. Keys are the input kinds the
// launch note (docs/apel/lifecycle-launch.md) documents.
const ROUTES = {
  idea_no_evidence: { step: "Discover", artifact: "Research note" },
  evidence_no_commit: { step: "Define", artifact: "Proposal" },
  proposal_accepted: { step: "Design", artifact: "Jobs map + screens" },
  design_accepted: { step: "Build", artifact: "Plan" },
  build_candidate: { step: "Verify", artifact: "Review record" },
  review_passed: { step: "Launch", artifact: "Release record" },
  released_with_data: {
    step: "Learn",
    artifact: "Dated observations under hypothesis IDs; superseded recommendation",
  },
};

const EARLIEST = ROUTES.idea_no_evidence;
const STEP_ORDER = ["Discover", "Define", "Design", "Build", "Verify", "Launch", "Learn"];
const ROUTE_BY_STEP = Object.fromEntries(Object.values(ROUTES).map((r) => [r.step, r]));
const VERIFY_INDEX = STEP_ORDER.indexOf("Verify");

// Artifact required to enter each step (Section 1 predecessors): Discover
// needs none, Research note feeds Define, Proposal feeds Design, Jobs map
// feeds Build, Plan feeds Verify, Review record feeds Launch, Release
// record feeds Learn.
const REQUIRED_ARTIFACT = {
  Discover: null,
  Define: "Research note",
  Design: "Proposal",
  Build: "Jobs map",
  Verify: "Plan",
  Launch: "Review record",
  Learn: "Release record",
};
// Artifact kind required to enter each step is enforced by the typed
// gate below (authorizeApel), not by free-text matching.
const REQUIRED_KIND = {
  Discover: null,
  Define: "research_note",
  Design: "proposal",
  Build: "jobs_map",
  Verify: "plan",
  Launch: "review_record",
  Learn: "release_record",
};
// Kind -> step it feeds (used only to suggest the earliest enterable
// step when a typed artifact does not authorize the natural step).
const FEEDS_STEP = {
  research_note: "Define",
  proposal: "Design",
  jobs_map: "Build",
  plan: "Verify",
  review_record: "Launch",
  release_record: "Learn",
  observations: "Learn",
};

export const ARTIFACT_SCHEMA_VERSION = 1;

function validOwnerDecisions(list, step, allowEmpty = false) {
  // Every entry must be a complete decision; one empty/malformed entry
  // denies (a valid sibling does not rescue it, null never throws).
  // Authorization is structured, never inferred from free text: an
  // entry authorizes entering step only when it explicitly declares
  // authorizesStep === step with effect !== reject. Prose such as
  // Cannot approve Launch never authorizes: no prose is parsed.
  // Produced artifacts (step undefined, allowEmpty) may carry no
  // decisions yet; approval is required only at step entry.
  if (!(Array.isArray(list) && (allowEmpty ? list.length >= 0 : list.length > 0) && list.every((d) => d && typeof d === "object"
    && typeof d.decision === "string" && d.decision.trim() !== ""
    && typeof d.by === "string" && d.by.trim() !== ""
    && isIsoDate(d.date)
    && (d.authorizesStep === undefined || STEP_ORDER.includes(d.authorizesStep))
    && (d.skipsSteps === undefined || (Array.isArray(d.skipsSteps) && d.skipsSteps.length > 0 && d.skipsSteps.every((s) => STEP_ORDER.includes(s))))
    && (d.effect === undefined || d.effect === "authorize" || d.effect === "reject")))) return false;
  if (!step) return true;
  if (list.some((d) => d.authorizesStep === step && d.effect === "reject")) return false;
  return list.some((d) => d.authorizesStep === step && d.effect === "authorize");
}

function isIsoDate(s) {
  if (typeof s !== "string" || s.trim() === "") return false;
  const t = s.trim();
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[Tt ]|$)/);
  if (!m) return false;
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return false;
  // Reject normalized impossible dates (2026-02-31 etc.) by validating
  // the written calendar date against the written timezone offset,
  // never the UTC day (2026-01-01T23:00:00-02:00 is Jan 1 local).
  const off = t.match(/([+-])(\d{2}):?(\d{2})\s*$/);
  // No offset: validate the written calendar date directly, never via
  // the host-local Date parse (timezone-dependent results).
  if (!off) {
    // Date.UTC maps years 00-99 to 1900-1999: build via
    // setUTCFullYear so 0099-01-01 stays year 99.
    const probe = new Date(0);
    probe.setUTCFullYear(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    probe.setUTCHours(0, 0, 0, 0);
    return probe.getUTCFullYear() === Number(m[1]) && probe.getUTCMonth() + 1 === Number(m[2]) && probe.getUTCDate() === Number(m[3]);
  }
  const local = new Date(d.getTime() + (off[1] === "+" ? 1 : -1) * (Number(off[2]) * 60 + Number(off[3])) * 60000);
  return local.getUTCFullYear() === Number(m[1]) && local.getUTCMonth() + 1 === Number(m[2]) && local.getUTCDate() === Number(m[3]);
}

function releaseProofOk(proof) {
  return proof && typeof proof === "object" && typeof proof.version === "string" && /^v\d+\.\d+\.\d+$/.test(proof.version)
    && typeof proof.reviewedCommit === "string" && /^[0-9a-f]{7,40}$/i.test(proof.reviewedCommit)
    && typeof proof.digest === "string" && /^sha256:[0-9a-f]{64}$/i.test(proof.digest);
}

function validObservations(r, inputArtifact) {
  // Learn output (Section 6): dated observations under the ORIGINAL
  // hypothesis IDs, superseding its recommendation in place.
  // Against a release_record input, hypothesisIds bind every entry.
  // Against a prior observations input, the output must PRESERVE
  // every prior observation (same hypothesisId/date/status/text) and
  // may only append new ones under the ORIGINAL IDs — history is
  // never dropped and never reattributed (Round 163).
  const STATUSES = new Set(["supported", "weakened", "refuted", "untested"]);
  const priorIds = inputArtifact && Array.isArray(inputArtifact.hypothesisIds) ? inputArtifact.hypothesisIds : null;
  const priorObs = inputArtifact && inputArtifact.kind === "observations" && Array.isArray(inputArtifact.observations) ? inputArtifact.observations : null;
  const obsKey = (o) => { const canon = (v) => Array.isArray(v) ? v.map(canon) : (v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v); return o && typeof o === "object" ? JSON.stringify(canon(o)) : ""; };
  const preservesPrior = priorObs === null || (Array.isArray(r?.observations) && priorObs.every((po, i) => obsKey(r.observations[i]) === obsKey(po)));
  // The original hypothesis list is carried in every observations
  // artifact (hypothesisIds): prior IDs derive ONLY from it, never
  // from observed entries — an ID with no observation yet is never
  // lost, and a foreign ID is never admitted (Round 166).
  const originalIds = priorIds !== null ? priorIds : (priorObs ? (Array.isArray(inputArtifact.hypothesisIds) ? inputArtifact.hypothesisIds : null) : (Array.isArray(r.hypothesisIds) ? r.hypothesisIds : null));
  const idsOk = (list) => Array.isArray(list) && list.length > 0 && list.every((v) => typeof v === "string" && v.trim() !== "") && new Set(list.map((v) => v.trim())).size === list.length;
  // Binding: release_record input binds supersededRecommendation to
  // its recommendationId; prior observations input binds it to its
  // replacementRecommendation. The presence of hypothesisIds on an
  // observations artifact must NOT route it into the release branch.
  const bindOk = priorObs !== null
    ? r.supersededRecommendation === inputArtifact?.replacementRecommendation
    : (priorIds === null || (typeof inputArtifact?.recommendationId === "string" && r.supersededRecommendation === inputArtifact.recommendationId));
  const newObservationOk = priorObs === null || (Array.isArray(r?.observations) && r.observations.slice(priorObs.length).every((o, i, arr) => !priorObs.some((po) => obsKey(po) === obsKey(o)) && arr.findIndex((x) => obsKey(x) === obsKey(o)) === i));
  const proofBindOk = inputArtifact && inputArtifact.kind === "release_record"
    ? releaseProofOk(r.releaseProof) && r.releaseProof.version === inputArtifact.version && r.releaseProof.reviewedCommit === inputArtifact.reviewedCommit && r.releaseProof.digest === inputArtifact.artifactProof?.digest
    : inputArtifact && inputArtifact.kind === "observations"
      ? releaseProofOk(r.releaseProof) && releaseProofOk(inputArtifact.releaseProof) && r.releaseProof.version === inputArtifact.releaseProof.version && r.releaseProof.reviewedCommit === inputArtifact.releaseProof.reviewedCommit && r.releaseProof.digest === inputArtifact.releaseProof.digest
      : releaseProofOk(r.releaseProof);
  return r && typeof r.id === "string" && r.id.trim() !== ""
    && Array.isArray(r.evidenceRefs) && r.evidenceRefs.length > 0
    && Array.isArray(r.observations) && r.observations.length > 0
    && idsOk(r.hypothesisIds)
    && (originalIds === null || (idsOk(originalIds) && originalIds.every((id) => r.hypothesisIds.includes(id)) && r.hypothesisIds.every((id) => originalIds.includes(id))))
    && (priorObs === null || r.observations.length > priorObs.length)
    && r.observations.every((o) => o && typeof o === "object"
      && typeof o.hypothesisId === "string" && o.hypothesisId.trim() !== ""
      && (originalIds === null || originalIds.includes(o.hypothesisId))
      && isIsoDate(o.date)
      && typeof o.observation === "string" && o.observation.trim().length >= 10 && !isPlaceholder(o.observation)
      && STATUSES.has(o.status))
    && preservesPrior
    && newObservationOk
    && typeof r.supersededRecommendation === "string" && r.supersededRecommendation.trim() !== ""
    && typeof r.replacementRecommendation === "string" && r.replacementRecommendation.trim() !== ""
    && r.replacementRecommendation !== r.supersededRecommendation
    && typeof r.priorRecommendationRetired === "boolean"
    && r.priorRecommendationRetired === true
    && proofBindOk
    && bindOk;
}

function isPlaceholder(s) {
  // Placeholder = marker token or empty text. Short strings are
  // valid references/metadata (evidenceRefs ["e1"], two-letter
  // owner names): length alone never makes a value a placeholder.
  return typeof s !== "string" || s.trim() === "" || /\b(TBD|TODO|FIXME|XXX)\b/i.test(s) || /appropriate handling/i.test(s);
}

function verifiable(s) {
  // EARS structural check only (no word-shape heuristics): a vague
  // outcome phrase, a trigger clause (when/if/while + event), an
  // outcome clause distinct from the trigger, and non-circularity.
  if (isPlaceholder(s)) return false;
  const text = String(s).toLowerCase();
  if (/\b(appropriate|proper|suitable|correct|adequate|reasonable|expected|normal|usual|good|right|useful|helpful|meaningful|clear|simple|easy|seamless|intuitive|friendly|effective|efficient|reliable|robust)\b[^.]*\b(response|result|outcome|message|behavior|behaviour|handling|value|amount|text|content|error|feedback|ui|experience)\b/.test(text)) return false;
  if (/\b(is|are|was|were|becomes?|became|feels?|looks?|seems?|appears?)\s+(appropriate|proper|suitable|correct|adequate|reasonable|expected|normal|usual|magical|amazing|wonderful|fantastic|awesome|great|good|bad|perfect|beautiful|nice|lovely|excellent|superb|outstanding|impressive|useful|helpful|meaningful|clear|simple|easy|seamless|intuitive|friendly|effective|efficient|reliable|robust|happy|glad|pleased|satisfied|delighted|content|fine|ok|okay|ready|successful|successfully)\b/.test(text)) return false;
  if (/\b(?:is|are|was|were|becomes?)\s+-?\d+(?:\.\d+)?\b/.test(text)) return false;
  if (/\bdoes\b[^.]*\b(something|anything|whatever|nothing|stuff)\b/.test(text)) return false;
  if (/\b(works|work|functions?|functioning|operates?|behaves?)\b/.test(text) && !/(\"[^\"]+\"|'[^']+'|-?\d+(\.\d+)?|\b(display|show|render|create|delete|update|save|store|send|receive|visible|shown|created|deleted|updated|saved|stored|sent|received|denied|granted|rejected|accepted|completed)\b)/.test(text)) return false;
  if (/\b(returns?|produces?|yields?|gives?|shows?|renders?|responds? with)\s+(a|an|the)\s+(result|response|outcome|message)\b(?!\s+(\d|with|containing|whose|equal|of\b|[\"']))/.test(text)) return false;
  const triggerAt = text.search(/\b(when|if|while)\b/);
  if (triggerAt < 0) return false;
  const parts = text.split(/[,;]/).map((c) => c.trim()).filter(Boolean);
  if (parts.length >= 2 && parts[0] === parts[parts.length - 1]) return false;
  // Outcome start: first comma/semicolon after the trigger, else
  // " the system " / " then ", else the comma-less second subject
  // ("when payment fails the retry button becomes disabled").
  let outcomeStart = text.indexOf(',', triggerAt);
  if (outcomeStart < 0) outcomeStart = text.indexOf(';', triggerAt);
  if (outcomeStart < 0) {
    const sysAt = text.indexOf(' the system ', triggerAt);
    const thenAt = text.indexOf(' then ', triggerAt);
    outcomeStart = sysAt >= 0 ? sysAt : thenAt;
  }
  if (outcomeStart < 0) {
    const tail = text.slice(triggerAt);
    const m = tail.match(/\b(when|if|while)\b[^,;]*?\b([a-z]+(?:s|ed))\s+(the|a|an)\s+([a-z][a-z0-9_-]*)/);
    if (!m) return false;
    outcomeStart = triggerAt + m.index + m[0].lastIndexOf(m[3] + " " + m[4]);
  }
  const triggerWords = new Set(text.slice(triggerAt, outcomeStart).split(/[^a-z0-9]+/).filter(Boolean));
  const outcomeWords = text.slice(outcomeStart).split(/[^a-z0-9]+/).filter(Boolean);
  if (outcomeWords.length < 2) return false;
  // Bare producer-less values ("status is 200", "status 200") open
  // at the field noun with nothing before it: no producer named.
  const body = outcomeWords[0] === "then" ? outcomeWords.slice(1) : outcomeWords;
  if (body[0] === "status" || body[0] === "code") return false;
  // Outcome must be distinct from the trigger: at least two content
  // words not in the trigger, or an explicit value.
  const distinct = outcomeWords.filter((w) => w.length >= 3 && !triggerWords.has(w));
  const outcomeText = text.slice(outcomeStart);
  const hasValue = /\"[^\"]+\"|'[^']+'|-?\d+(\.\d+)?/.test(outcomeText);
  // A bare value ("If x, then 200") is not a criterion: the outcome
  // must name a subject and an observable reaction, not just a value.
  // The subject may omit the article ("retry button becomes disabled"):
  // what matters is a subject NP - optionally article-led, or a bare
  // noun compound - followed by a predicate, not the article itself.
  // The predicate is required: a subject noun-phrase alone ("the
  // response from service") names no verifiable reaction and denies.
  // The predicate token must be a REAL predicate after the subject
  // NP: a plural noun inside a prepositional phrase ("the response
  // from services") ends in -s but is no verb, so a verb-shaped
  // token immediately after a preposition never counts.
  const prepWords = new Set(["from", "of", "to", "for", "with", "in", "on", "at", "by", "into", "over", "under", "through", "during", "before", "after"]);
  const outTokenList = outcomeText.split(/[^a-z0-9]+/).filter(Boolean);
  const predAt = outTokenList.findIndex((w, i) => i >= 1 && (/^(is|are|was|were|becomes?|became)$/.test(w) || (/^[a-z]+(?:s|ed)$/.test(w) && !prepWords.has(outTokenList[i - 1]))) && outTokenList.slice(0, i).some((t) => !["the", "a", "an", "then"].includes(t) && !prepWords.has(t)));
  const hasSubject = predAt >= 1;
  // A fragment that drops the copula ("the response from service.")
  // has a subject NP but no predicate, so it denies here.
  // No closed reaction-verb list: the outcome must structurally name
  // a subject plus a predicate (at least one token past "the <noun>"),
  // and must not be a generic-object outcome ("shows something").
  if (/\b(shows?|displays?|renders?|returns?|produces?|emits?) (something|anything|whatever|nothing)\b/.test(outcomeText)) return false;
  // A generic verb with a pronoun object names no observable effect.
  if (/\b(handles?|handle|manages?|processes?|process|does|did|performs?|perform|executes?|runs?|run|completes?|complete|serves?|serve|acts?|act|interacts?|responds?|respond|actions?|action)\s+(it|this|that|these|those|them|the request|the task|the work|the operation)\b/.test(outcomeText)) return false;
  if (/\b(handles?|processes?|executes?|completes?|does)\s+(it|this|that|these|those|them)\s*(?:$|[.!?])/i.test(outcomeText)) return false;
  const hasReaction = outcomeWords.length >= 3;
  // A verb-shaped predicate alone is not an observable result
  // ("the system thinks"): the outcome needs a value, a copula
  // state, an event/terminal verb, or an object verb with a
  // complement naming what happened.
  const predWord = predAt >= 0 ? outTokenList[predAt] : "";
  const copulaPred = /^(is|are|was|were|becomes?|became)$/.test(predWord);
  const eventVerb = /^(exits?|completes?|fails?|succeeds?|arrives?|appears?|loads?|opens?|closes?|starts?|finishes?|denies|denied|grants?|granted|rejects?|rejected|accepts?|accepted|disables?|disabled|enables?|enabled)$/.test(predWord);
  const objectVerb = /^(shows?|displays?|renders?|emits?|creates?|deletes?|updates?|saves?|stores?|sends?|receives?|prints?|writes?|logs?|returns?|produces?|yields?)$/.test(predWord);
  const predicateObservable = predAt >= 0 && (hasValue || (copulaPred && outTokenList.length > predAt + 1) || eventVerb || (objectVerb && outTokenList.length > predAt + 1));
  return (distinct.length >= 2 || hasValue) && hasSubject && hasReaction && predicateObservable;
}

function headCommitFromLog(log) {
  if (typeof log !== "string") return null;
  const m = log.trim().match(/^(?:commit\s+)?([0-9a-f]{7,40})\b/i);
  return m ? m[1].toLowerCase() : null;
}

// One brief.subject rule for Verify-produced and Launch-input: the
// brief subject must be bound to the verified git subject - the
// exact log, the log head line, or a label carrying the HEAD hash.
// A hash-less arbitrary label, or one naming a different hash,
// never matches in either phase.
function briefSubjectMatches(briefSubject, log) {
  if (typeof briefSubject !== "string" || typeof log !== "string" || log.trim() === "") return false;
  const subject = briefSubject.trim();
  if (subject === "") return false;
  const headLine = log.split("\n")[0];
  const headHash = headCommitFromLog(log);
  // A subject naming a DIFFERENT commit alongside the HEAD hash is
  // contradictory, never a match: reject on any foreign hash token
  // (prefix-compatible abbreviations of the HEAD hash are the same
  // commit, not a different one).
  const hashes = subject.toLowerCase().match(/\b[0-9a-f]{7,40}\b/g) ?? [];
  if (headHash !== null && hashes.some((h) => h !== headHash && !headHash.startsWith(h) && !h.startsWith(headHash))) return false;
  return briefSubject === log
    || (headLine !== "" && subject.includes(headLine))
    || (headHash !== null && subject.toLowerCase().includes(headHash));
}

function sameCommit(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.trim() === "" || b.trim() === "") return false;
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  return /^[0-9a-f]{40}$/.test(x) && /^[0-9a-f]{40}$/.test(y) && x === y;
}

// status --porcelain -uall lists untracked filenames but never their
// contents: the host gitSubject carries an untrackedFingerprint over
// untracked file contents so a content edit that leaves the listing
// unchanged still invalidates the reviewed subject (Round 146).
function subjectHasUntracked(status) {
  return typeof status === "string" && status.split(/\r?\n/).some((l) => l.startsWith("??"));
}
function untrackedFingerprintOf(subject) {
  return subject && typeof subject.untrackedFingerprint === "string" && subject.untrackedFingerprint.trim() !== "" ? subject.untrackedFingerprint : null;
}
function subDiffOk(subject) {
  return subject && typeof subject.diff === "string" && typeof subject["diff --cached"] === "string";
}
function sameSubDiff(a, b) {
  return Boolean(a && b && typeof a.diff === "string" && typeof b.diff === "string" && typeof a["diff --cached"] === "string" && typeof b["diff --cached"] === "string" && a.diff === b.diff && a["diff --cached"] === b["diff --cached"]);
}

// Test-selection values (--test-name-pattern, --grep, -k, -run) name
// tests to run; they never select a destination. Strip their values
// before destination classification so a test NAMED with a URL or a
// production-like string stays local (Round 152).
function withoutTestSelectionValues(cmd) {
  if (typeof cmd !== "string") return cmd;
  return cmd
    .replace(/--test-name-pattern(?:=|\s+)(?:"[^"]*"|'[^']*'|\S+)/gi, "--test-name-pattern")
    .replace(/--testNamePattern(?:=|\s+)(?:"[^"]*"|'[^']*'|\S+)/gi, "--testNamePattern")
    .replace(/(^|\s)(--grep|-k|-run)(?:=|\s+)(?:"[^"]*"|'[^']*'|\S+)/gi, "$1$2");
}

// Split a command chain on &&, ||, ;, |, & respecting single and
// double quotes: a separator inside a quoted value (for example
// --test-name-pattern='foo; bar') is data, not a chained command.
function splitCommandSegments(cmd) {
  if (typeof cmd !== "string") return [];
  const segs = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    const code = ch.charCodeAt(0);
    if (quote === "'") {
      cur += ch;
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      cur += ch;
      if (code === 92 && i + 1 < cmd.length) { cur += cmd[++i]; continue; }
      if (ch === '"') quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; cur += ch; continue; }
    if (code === 92) { cur += ch; if (i + 1 < cmd.length) cur += cmd[++i]; continue; }
    if ((ch === "&" && cmd[i + 1] === "&") || (ch === "|" && cmd[i + 1] === "|")) { segs.push(cur); cur = ""; i++; continue; }
    if (ch === ";" || ch === "|" || ch === "&" || code === 10 || code === 13) { segs.push(cur); cur = ""; continue; }
    cur += ch;
  }
  segs.push(cur);
  return segs.map((x) => x.trim()).filter((x) => x !== "");
}

// Remove quoted spans so operators inside quoted values (for
// example a test-name pattern containing '>') are data, while
// unquoted shell syntax remains visible to classification.
function stripQuotedSpans(cmd) {
  if (typeof cmd !== "string") return "";
  let out = "";
  let quote = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote === "'") { if (ch === "'") quote = null; continue; }
    if (quote === '"') {
      if (ch.charCodeAt(0) === 92) { i++; continue; }
      if (ch === '"') quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch.charCodeAt(0) === 92 && i + 1 < cmd.length) { out += ch; out += cmd[++i]; continue; }
    out += ch;
  }
  return out;
}

// Options that WRITE result/report files to a path value
// (--junitxml=..., --coverprofile=...): the destination file is
// unverified and may be a served path, so it is never a plain
// local check and classifies production-touching instead.
const OUTPUT_PATH_RE = /(?:--(?:junit-?xml|html|json-report-file|basetemp|output-file|outputfile|output|out|outfile|result-file|results-file|log-file|trace-file|coverprofile|cpuprofile|memprofile|artifact-path|reporter-destination|test-reporter-destination)(?:=|\s|$)|--[a-z-]*cov(?:erage)?-report(?:=|\s)|--[a-z-]*?(?:temp[-_]?dir|tmp[-_]?dir|cache[-_]?dir|output[-_]?dir|report[-_]?dir|target[-_]?dir|destination|directory|folder)[a-z-]*?(?:=|\s)|--[a-z-]*?(?:file|path)(?:=|\s)|(?:^|\s)-(?:coverprofile|cpuprofile|memprofile|blockprofile|mutexprofile|trace)(?:=|\s))/i;

// Resolved package scripts decide locality for
// npm test / npm run <name>: the resolved command must itself be a
// recognized local test command. Without resolution info the script
// is opaque and the command is NOT local (production approval path).
function resolvesLocally(cmd, scripts, seen = new Set()) {
  if (typeof cmd !== "string") return false;
  // Command/process substitution runs a hidden command before the
  // test: "node --test $(curl ...)" is never a plain local check.
  // Unresolved shell variables ($FLAGS, $@, $1) never expand here:
  // their contents could add code-loading or destination options
  // (pytest $FLAGS with FLAGS=-p<plugin>), so they deny locality
  // before any direct-runner shortcut (Round 155).
  if (/\$[A-Za-z_@*#?$!0-9{]/.test(cmd)) return false;
  if (/\$\(|`[^`]*`|\$\{|>\(|<\(|\/dev\/(tcp|udp)\b|>&?\s*\/dev\//.test(cmd)) return false;
  // Shell redirections write to destinations this gate cannot
  // verify ("node --test > /var/www/html/index.html" overwrites a
  // served file): never a plain local check (quoted text excluded).
  if (/[<>]/.test(stripQuotedSpans(cmd))) return false;
  const destCmd = withoutTestSelectionValues(cmd);
  if (OUTPUT_PATH_RE.test(destCmd)) return false;
  // Destination flags deny locality BEFORE the direct-runner
  // shortcut: "node --test --host=prod.example.com" targets
  // production even though it starts with a local runner.
  if (/https?:\/\//i.test(destCmd) || /--(host|url|endpoint|base[-_]?url|target|server|backend|upstream|origin|config|env|environment|profile|mode|stage)[=\s]|[-\s]-[a-z-]*file\b|--[a-z-]*-file\b/i.test(destCmd)) return false;
  // Code-loading options preload unverified code that may deploy:
  // --require/-r, --import, --loader, NODE_OPTIONS preloads.
  if (/--(require|loader|experimental-loader|preload|test-reporter)\b|--import(?:(?=$|[\s=])|-(?!mode\b))|(?:^|\s)-r\s*\S+|(?:^|\s)-r\S+|(?:^|\s)-exec\b|--exec\b|(?:^|\s)-toolexec\b|--toolexec\b|\bpytest\b[^&|;\r\n]*\s-p\S*|\bpytest\b[^&|;\r\n]*\s-c\S*|\bpytest\b[^&|;\r\n]*\s-o\S*|--override-ini\b|--plugin\b|--config\b|NODE_OPTIONS\s*=\s*\S*(--require|--import|--loader)/i.test(cmd)) return false;
  if (/--(script-shell|prefix|workspace|workspaces|dir|cwd|root)\b|(?:^|\s)-w\s+\S+/i.test(cmd)) return false;
  // Direct local runners need no resolution — but EVERY chained
  // segment is examined first: "node --test && npm(ERROR) run ship"
  // hides a second command. Only a single-segment direct runner
  // qualifies without script metadata.
  const earlySegs = splitCommandSegments(cmd);
  const isDirect = (x) => /^(node --test|bun test|pytest|go test|cargo test)(\s|$)/i.test(x);
  if (earlySegs.length === 1 && isDirect(earlySegs[0])) return true;
  if (earlySegs.length > 1 && earlySegs.every(isDirect)) return true;
  // Package-manager commands are NEVER local without trusted
  // script resolution: an unresolved test script (or its
  // pretest/posttest hooks) may publish. Direct local runners
  // above qualify without metadata; npm/pnpm/yarn/bun always
  // require the trusted resolution below (fail closed).
  // No resolution supplied for an npm chain: the script is opaque;
  // deny the local classification (production approval path).
  if (!scripts || typeof scripts !== "object") return false;
  // Resolve the WHOLE chain: every npm run/test segment in the
  // command (including resolved scripts that call further scripts,
  // test -> npm run build -> npm publish) must resolve locally.
  // Cycles or missing entries deny. Direct local runners
  // (node --test, pytest...) need no resolution.
  // Every chained segment of the (resolved) command must itself
  // resolve locally; a resolved script chaining a publish segment
  // fails at that segment.
  const segs = splitCommandSegments(cmd);
  if (segs.length === 0) return false;
  for (const seg of segs) {
    // Destination flags inside ANY segment (resolved or direct):
    // a resolved script targeting production is not local.
    const destSeg = withoutTestSelectionValues(seg);
    if (/https?:\/\//i.test(destSeg) || /--(host|url|endpoint|base[-_]?url|target|server|backend|upstream|origin|config|env|environment|profile|mode|stage)[=\s]|[-\s]-[a-z-]*file\b|--[a-z-]*-file\b/i.test(destSeg)) return false;
    if (/--(require|loader|experimental-loader|preload|test-reporter)\b|--import(?:(?=$|[\s=])|-(?!mode\b))|(?:^|\s)-r\s*\S+|(?:^|\s)-r\S+|(?:^|\s)-exec\b|--exec\b|(?:^|\s)-toolexec\b|--toolexec\b|\bpytest\b[^&|;\r\n]*\s-p\S*|\bpytest\b[^&|;\r\n]*\s-c\S*|\bpytest\b[^&|;\r\n]*\s-o\S*|--override-ini\b|--plugin\b|--config\b|NODE_OPTIONS\s*=\s*\S*(--require|--import|--loader)/i.test(seg)) return false;
    if (/--(script-shell|prefix|workspace|workspaces|dir|cwd|root)\b|(?:^|\s)-w\s+\S+/i.test(seg)) return false;
    if (/^(node --test|bun test|pytest|go test|cargo test)(\s|$)/i.test(seg)) continue;
    const m = seg.match(/^\s*(?:npm|pnpm|yarn|bun)\s+(?:run\s+([A-Za-z0-9:_-]+)|test\b)/i);
    if (!m) return false;
    const name = m[1] ?? "test";
    if (seen.has(name)) return false;
    const resolved = scripts[name];
    if (typeof resolved !== "string") return false;
    // npm also runs pre<name> and post<name> lifecycle hooks with
    // the script: a publishing pretest/posttest rides along, so
    // every hook present must resolve locally too.
    for (const hook of [`pre${name}`, `post${name}`]) {
      const hookCmd = scripts[hook];
      if (hookCmd === undefined) continue;
      if (seen.has(hook)) return false;
      if (typeof hookCmd !== "string") return false;
      const hookSeen = new Set(seen);
      hookSeen.add(name);
      hookSeen.add(hook);
      if (!resolvesLocally(hookCmd, scripts, hookSeen)) return false;
    }
    const nextSeen = new Set(seen);
    nextSeen.add(name);
    if (!resolvesLocally(resolved, scripts, nextSeen)) return false;
  }
  return true;
}

function isLocalTestCommand(cmd) {
  if (typeof cmd !== "string") return false;
  const c = cmd.trim().toLowerCase();
  return /^npm test\b/.test(c) || /^npm run (test|build|lint|typecheck|check|unit|e2e|verify)(?::test)?\b/.test(c) || /^(node --test|bun test|pytest|go test|cargo test)\b/.test(c);
}

function touchesProduction(r, trustedScripts = null) {
  // Explicit marker required: every plan declares touchesProduction
  // true/false. Production classification comes from the declared
  // marker and structured test targets (targets[].environment), never
  // from free-text mentions such as no production traffic in prose.
  if (r.touchesProduction !== true && r.touchesProduction !== false) return "undeclared";
  const targets = Array.isArray(r.testTargets) ? r.testTargets : [];
  const invalidTarget = r.testTargets !== undefined && (!Array.isArray(r.testTargets) || r.testTargets.some((t) => !t || typeof t !== "object" || typeof t.environment !== "string" || t.environment.trim() === ""));
  const prodTarget = targets.some((t) => t && typeof t === "object" && typeof t.environment === "string" && (/^(production|prod|live)[-_. ]/i.test(t.environment.trim()) || /^(production|prod|live)$/i.test(t.environment.trim())));
  // tests[] entries must each declare an environment; entries aimed at
  // production (structured environment) classify as production-touching
  // even when the plan-level marker says false.
  const testsList = Array.isArray(r.tests) ? r.tests : [];
  const breakdownTests = Array.isArray(r.workBreakdown) ? r.workBreakdown.flatMap((w) => (w && typeof w.tests === "string" ? [{ command: w.tests, environment: "local" }] : (Array.isArray(w?.tests) ? w.tests : []))) : [];
  const allTests = [...testsList, ...breakdownTests];
  const prodEntry = allTests.some((t) => {
    // Publish/deploy actions in ANY command classify production first,
    // before trusting a declared local environment or a negation in
    // prose (no production traffic; npm publish still publishes).
    const cmd = typeof t === "string" ? t : (t && typeof t.command === "string" ? t.command : "");
    const destCmd = withoutTestSelectionValues(cmd);
    // Command position decides publish/deploy: arguments of a
    // recognized direct local runner are filenames, not commands
    // ("node --test tests/publish.test.js" is a local test).
    const isDirectRunnerCmd = /^\s*(node --test|bun test|pytest|go test|cargo test)(\s|$)/i.test(cmd);
    // Direct runner: first segment is the runner + its file args;
    // only chained segments after it can publish.
    const stripTestArgs = (seg) => {
      const t = seg.trim();
      if (/^(npm|pnpm|yarn|bun)\s+(test|t|run\s+(test|build|lint|typecheck|check|unit|e2e|verify)(?::test)?)(\s|$)/i.test(t)) {
        const words = t.split(/\s+/);
        return words.slice(0, words[1]?.toLowerCase() === "run" ? 3 : 2).join(" ");
      }
      return t;
    };
    if (/(?:^|\s)--prod(?:uction)?(?:\s|$|=)|(?:^|\s)-prod(?:\s|$)|env=prod(?:uction)?\b|--env\s+prod(?:uction)?\b/i.test(destCmd)) return true;
    // Unquoted redirections write to unverified destinations: a
    // served-file overwrite is production-touching and requires
    // production-test approval, never a plain local check.
    if (/[<>]/.test(stripQuotedSpans(cmd))) return true;
    if (OUTPUT_PATH_RE.test(destCmd)) return true;
    // Publish/deploy words are searched ONLY in command position:
    // every direct-runner segment contributes nothing (its file
    // arguments are test filenames, e.g. tests/publish.test.js),
    // npm-test segments contribute only the stripped command, and
    // every other/chained segment is probed as a command.
    const segmentProbe = (seg) => {
      const s = seg.trim();
      if (/^(node --test|bun test|pytest|go test|cargo test)(\s|$)/i.test(s)) return "";
      return stripTestArgs(s);
    };
    const publishProbe = splitCommandSegments(cmd).map(segmentProbe).filter((s) => s !== "").join(" && ");
    if (/\bpublish\b|\bs3:\/\/|\bgs:\/\/|(--prod(?:uction)?(?:\s|$|=)|-prod(?:\s|$)|env=prod(?:uction)?\b|--env\s+prod(?:uction)?\b)|\bgit\s+push\b[^.]*\bv?\d+\.\d+\.\d+\b|\bgit\s+push\b[^.]*--tags\b|\bgit\s+push\b|\b(aws|gcloud|az|gsutil|gh|vercel|netlify|flyctl|railway)\b[^.]*\b(sync|cp|mv|rm|create|release|deploy|publish|push|apply|run|upload)\b|\b(npm run deploy|npm run release|docker push|kubectl|terraform apply|gh release|release create|deploy-prod|release-prod|scripts\/(?:release|deploy|publish))\b|\bdeploy\b/i.test(publishProbe)) return true;
    // Unclassifiable script invocations (node scripts/release.js and
    // similar) may publish/deploy: treat as production-touching.
    // Direct test-runner file arguments are test files, not scripts
    // to execute separately (node --test tests/publish.test.js).
    if (!isDirectRunnerCmd && /\b(node|bun|deno|python\d*)\s+[^\s]*\.(?:js|mjs|cjs|ts|py)\b/i.test(cmd)) return true;
    // Opaque npm scripts (npm run ship) resolve to unknown commands
    // that may publish/deploy: treat as potentially production.
    // Explicitly local test/build names are the only safe allowlist.
    // Every chained segment (&&, ||, ;, |, &) is classified: an
    // opaque script after the first command (npm run ship in
    // "npm run test && npm run ship") hides a possible publish.
    const npmRun = cmd.match(/\b(?:npm|pnpm|yarn|bun)\s+run\s+([A-Za-z0-9:_-]+)/i);
    if (npmRun && !/^(test|build|lint|typecheck|check|unit|e2e|verify)(?::test)?$/i.test(npmRun[1])) return true;
    const segments = splitCommandSegments(cmd);
    for (const seg of segments) {
      const segRun = seg.match(/\b(?:npm|pnpm|yarn|bun)\s+run\s+([A-Za-z0-9:_-]+)/i);
      if (segRun && !/^(test|build|lint|typecheck|check|unit|e2e|verify)(?::test)?$/i.test(segRun[1])) return true;
      if (/\b(node|bun|deno|python\d*)\s+[^\s]*\.(?:js|mjs|cjs|ts|py)\b/i.test(seg) && !isLocalTestCommand(seg)) return true;
      // Shell-script invocations (bash ship.sh, ./deploy.sh) are
      // unclassifiable scripts: potentially production-reaching.
      if (/\b(bash|sh|zsh|fish)\s+\S+\.(?:sh|bash)\b/i.test(seg) || /^\s*\.\/\S+\.(?:sh|bash|js|mjs|cjs|ts|py)\b/i.test(seg)) return true;
      if (/\b(publish|deploy)\b/i.test(stripTestArgs(seg)) && !/^\s*(node --test|bun test|pytest|go test|cargo test)(\s|$)/i.test(seg)) return true;
      // Any chained segment that is not a recognized local test
      // command is unclassifiable and may reach production
      // (curl -X POST 10.0.0.5 after &&, structured entries too).
      if (segments.length > 1 && !isLocalTestCommand(seg) && resolvesLocally(seg, trustedScripts) !== true) return true;
    }
    // Actual destination wins over declared environment: a host flag,
    // URL, or endpoint env assignment in the command reaches its
    // target even when environment says "local"
    // (npm test -- --host=prod.example.com). Unrecognized flag
    // arguments (--host/--url/--endpoint/--base*) are unclassifiable
    // and classify as production-touching.
    if (/https?:\/\//i.test(destCmd) || /\b(host|url|endpoint|base[-_]?url|target|server|api[-_]?url)\s*=\s*\S+\.(com|io|net|org|dev|app|ai|co|internal|local|lan|corp|intranet)(\/|\b)/i.test(destCmd) || /--(host|url|endpoint|base[-_]?url|target|server|backend|upstream|origin)[=[\s]/i.test(destCmd) || /\b[A-Z_]*(URL|HOST|ENDPOINT)\s*=\s*\S+\.(com|io|net|org|internal|local|lan|corp)\b/i.test(destCmd) || /(^|\s)(prod|live)(\.|-|\s|$)/i.test(destCmd.split(/\s+/).filter((a) => a.startsWith("--") || a.includes(".")).join(" ")) || /\b(prod|live)\b[^.]*\.(com|io|net|org|dev|app|internal|lan|corp)\b/i.test(destCmd)) return true;
    // Unresolved flag targets may point anywhere: --config prod,
    // --env staging, --profile prod... The config file resolves to
    // an unknown target, so the test classifies production-touching
    // unless the flag value is a recognized local profile.
    // EVERY occurrence evaluated separately: a local-profile flag
    // must not mask a later production one (--config=local
    // --config=prod). Any non-local occurrence classifies production.
    // Config/env file loading: --env-file=prod.env (and similar
    // *-file options) loads unverified configuration that may point
    // at production; file contents are never resolved here.
    if (/--\S*-file\b/i.test(destCmd)) return true;
    const flagOccurrences = [...destCmd.matchAll(/--(config|env|environment|profile|mode|stage|target-env)[=\s]+(\S+)/gi)];
    if (flagOccurrences.some((m) => !/^(test|local|development|dev|unit|ci)$/i.test(m[2]))) return true;
    if (/--config\s+\S*prod\S*/i.test(destCmd)) return true;
    if (t && typeof t === "object") {
      if (typeof t.environment !== "string" || t.environment.trim() === "") return true;
      if (/^(production|prod|live)[-_. ]/i.test(t.environment.trim()) || /^(production|prod|live)[-_. ]/i.test(t.environment.trim()) || /^(production|prod|live)$/i.test(t.environment.trim()) || !/^(local|test|testing|dev|development|unit|ci|sandbox|mock|fake|staging|stage|preview|canary|non[-_ ]?prod|non[-_ ]?production)[-_. ]/i.test(t.environment.trim()) && !/^(local|test|testing|dev|development|unit|ci|sandbox|mock|fake|staging|stage|preview|canary|non[-_ ]?prod|non[-_ ]?production)$/i.test(t.environment.trim()) || /https?:\/\//i.test(destCmd)) return true;
      // The declared environment never makes an UNVERIFIABLE
      // destination local: only resolved-local commands classify
      // local (chains resolved via packageScripts, or direct
      // local runners). curl/http clients, unknown binaries, and
      // unresolved scripts may reach production from any host.
      // A direct runner does not excuse the rest of the chain:
      // "node --test && npm run test" resolves EVERY segment.
      if (resolvesLocally(cmd, trustedScripts) !== true) return true;
      // Even a direct runner with shell substitution runs hidden
      // commands first (node --test $(curl ...)): never local.
      if (/\$\(|`[^`]*`|\$\{|>\(|<\(|\/dev\/(tcp|udp)\b|>&?\s*\/dev\//.test(cmd)) return true;
      if (/--(require|loader|experimental-loader|preload|test-reporter)\b|--import(?:(?=$|[\s=])|-(?!mode\b))|(?:^|\s)-r\s*\S+|(?:^|\s)-r\S+|(?:^|\s)-exec\b|--exec\b|(?:^|\s)-toolexec\b|--toolexec\b|\bpytest\b[^&|;\r\n]*\s-p\S*|\bpytest\b[^&|;\r\n]*\s-c\S*|\bpytest\b[^&|;\r\n]*\s-o\S*|--override-ini\b|--plugin\b|--config\b|NODE_OPTIONS\s*=\s*\S*(--require|--import|--loader)/i.test(cmd)) return true;
      if (/--(script-shell|prefix|workspace|workspaces|dir|cwd|root)\b|(?:^|\s)-w\s+\S+/i.test(cmd)) return true;
      return false;
    }
    if (typeof t === "string") {
      // Recognized local test commands are local UNLESS their target
      // reaches production (URL or production host) or the chain
      // contains any other segment (npm test && bash ship.sh): every
      // segment of a string entry must be a local test command.
      if (/https?:\/\//i.test(withoutTestSelectionValues(t))) return true;
      const segs = splitCommandSegments(t);
      if (segs.length > 0 && segs.every((x) => isLocalTestCommand(x) && resolvesLocally(x, trustedScripts) === true)) return false;
      return true;
    }
    if (typeof t !== "string") return true;
    return true;
  });
  return r.touchesProduction === true || invalidTarget || prodTarget || prodEntry;
}

// Every test command declared by a plan (tests[] +
// workBreakdown[].tests), as exact strings. Production-test
// approval scope binds to these exact commands (Round 135).
// Only the commands classified as production-touching (Round 137):
// a plan's local tests never need production approval, and an
// artifact declaring no production commands can never be
// 'approved' (empty-list every() must not lift the restriction).
function productionTestCommands(r, trustedScripts = null) {
  const testsList = Array.isArray(r?.tests) ? r.tests : [];
  const breakdownTests = Array.isArray(r?.workBreakdown) ? r.workBreakdown.flatMap((w) => (w && typeof w.tests === "string" ? [{ command: w.tests, environment: "local" }] : (Array.isArray(w?.tests) ? w.tests : []))) : [];
  const prodEntryOf = (t) => {
    const probe = { touchesProduction: false, tests: [t] };
    return touchesProduction(probe, trustedScripts) === true;
  };
  const dedupTrim = (list) => [...new Set(list
    .map((t) => typeof t === "string" ? t : (t && typeof t.command === "string" ? t.command : null))
    .filter((c) => typeof c === "string" && c.trim() !== "")
    .map((c) => c.trim()))];
  // A production testTargets entry produces a non-empty scope even
  // when every declared command classifies local in isolation:
  // the target itself makes the plan production-touching, so the
  // approval scope is every command the plan declares.
  const targets = Array.isArray(r?.testTargets) ? r.testTargets : [];
  const prodTarget = targets.some((t) => t && typeof t === "object" && typeof t.environment === "string" && (/^(production|prod|live)[-_. ]/i.test(t.environment.trim()) || /^(production|prod|live)$/i.test(t.environment.trim())));
  const invalidTargetScope = r?.testTargets !== undefined && (!Array.isArray(r.testTargets) || r.testTargets.some((t) => !t || typeof t !== "object" || typeof t.environment !== "string" || t.environment.trim() === ""));
  if (invalidTargetScope) return dedupTrim([...testsList, ...breakdownTests]);
  if (prodTarget) return dedupTrim([...testsList, ...breakdownTests]);
  return dedupTrim([...testsList, ...breakdownTests].filter(prodEntryOf));
}

function noPlaceholders(value) {
  if (typeof value === "string") return !isPlaceholder(value);
  if (Array.isArray(value)) return value.every(noPlaceholders);
  if (value && typeof value === "object") return Object.values(value).every(noPlaceholders);
  return true;
}

// Placeholder scan for the designated TEXTUAL plan fields only.
// Identifier fields (id, commit, hypothesisIds, ...) are excluded:
// short valid IDs such as "p1" are not placeholders.
function planTextualFieldsOk(r) {
  const isIdentKey = (k) => k === "id" || /Id$/.test(k) || k === "commit";
  const stripEnv = (v) => (Array.isArray(v) ? v.map(stripEnv) : (v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => !isIdentKey(k)).map(([k, val]) => [k, stripEnv(val)])) : v));
  // Scan EVERY textual field of the plan (no allowlist: an extra
  // free-text field carrying TBD must fail too). Identifier fields
  // (id, *Id, commit) keys are excluded by stripEnv but their
  // VALUES are checked for placeholder markers below; environment and
  // evidence-reference values are textual and scanned
  // (environment: "TBD" and evidenceRefs: ["TBD"] fail).
  const identValues = [];
  const collectIdents = (v) => {
    if (Array.isArray(v)) return v.forEach(collectIdents);
    if (v && typeof v === "object") for (const [k, val] of Object.entries(v)) {
      if (isIdentKey(k) && typeof val === "string") identValues.push(val);
      else collectIdents(val);
    }
  };
  collectIdents(r);
  const fields = [stripEnv(r), r.provenance?.source, r.provenance?.producedAt];
  return fields.every(noPlaceholders)
    && identValues.every((v) => v.trim() !== "" && !/\b(TBD|TODO|FIXME|XXX)\b/i.test(v) && !/appropriate handling/i.test(v));
}

function stoppingRuleDefaultOk(rule) {
  // Exact default formulation only, matched on the canonicalized
  // token sequence (either clause order). A scrambled rule that
  // swaps the thresholds ("zero introduced findings of any age and
  // zero high/critical above low") is not the default and denies:
  // word presence alone never admits a rule whose declared meaning
  // differs from the enforced thresholds (zero INTRODUCED above
  // Low; zero High/Critical of any age).
  const t = String(rule ?? "").trim().toLowerCase().replace(/[^a-z0-9/]+/g, " ").replace(/\s+/g, " ").trim();
  return t === "zero introduced findings above low and zero high/critical of any age" || t === "zero high/critical of any age and zero introduced findings above low";
}

function stoppingRuleStricterOk(rule, findings) {
  if (typeof rule !== "string" || !Array.isArray(findings)) return false;
  // Only supported formulations are admitted, matched exactly after
  // canonicalization (case/punctuation-insensitive). Any other rule
  // text - including extra constraints this gate does not interpret,
  // such as also banning PRE-EXISTING Medium findings - is denied,
  // never partially honored.
  const t = rule.trim().toLowerCase().replace(/[^a-z0-9/]+/g, " ").replace(/\s+/g, " ").trim();
  const sevOf = (f) => String(f?.severity ?? "").trim().toLowerCase();
  const isValidFinding = (f) => f && typeof f === "object" && ["INTRODUCED", "PRE-EXISTING"].includes(f.origin) && ["low", "medium", "high", "critical"].includes(sevOf(f));
  if (!findings.every(isValidFinding)) return false;
  if (t === "zero findings" || t === "zero findings of any severity" || t === "zero findings of any age") return findings.length === 0;
  // Zero INTRODUCED of any severity, zero PRE-EXISTING High/Critical.
  if (t === "zero introduced findings and zero high/critical of any age" || t === "zero introduced findings and zero high/critical" || t === "zero high/critical of any age and zero introduced findings" || t === "zero high/critical and zero introduced findings") {
    return findings.every((f) => f.origin !== "INTRODUCED" && !(f.origin === "PRE-EXISTING" && ["high", "critical"].includes(sevOf(f))));
  }
  // Zero INTRODUCED above Low, zero High/Critical of any age.
  if (t === "zero introduced findings above low and zero high/critical of any age" || t === "zero high/critical of any age and zero introduced findings above low") {
    return findings.every((f) => { const s2 = sevOf(f); return !(f.origin === "INTRODUCED" && ["medium", "high", "critical"].includes(s2)) && s2 !== "high" && s2 !== "critical"; });
  }
  return false;
}

function doneWhenConcreteOk(p) {
  const dw = p && p.doneWhen;
  if (typeof dw !== "string" || dw.trim() === "") return false;
  // Both halves are required: (1) an observable result inside the
  // doneWhen text itself, and (2) a concrete check linked to that
  // doneWhen (phase check/tests sharing its content words, or a
  // verifiable acceptance criterion equal to / sharing words with
  // it). A bare "the system runs" - generic verb, no object, no
  // value - satisfies neither half, however many tests the phase
  // declares.
  // A vague success claim ("the system is successful") names no
  // measurable effect, however the sentence is structured.
  if (/\b(?:is|are|was|were|becomes?)\s+(?:a\s+)?success(?:ful|fully)?\b/i.test(dw)) return false;
  const genericObject = /^(something|anything|whatever|nothing|result|response|outcome|message)$/i;
  let observable = /"[^"]+"|'[^']+'|-?\d+(\.\d+)?/.test(dw);
  if (!observable) {
    const m = dw.match(/\b(emits?|creates?|deletes?|updates?|saves?|stores?|sends?|receives?|shows?|displays?|renders?|prints?|writes?|reads?|logs?|returns?|produces?)\s+(?:a|an|the)\s+([a-z][a-z0-9_-]*)/i);
    observable = !!m && !genericObject.test(m[2]);
  }
  if (!observable) observable = /\b(?:is|are|was|were|becomes?)\s+(displayed|shown|visible|hidden|disabled|enabled|present|absent|sent|created|deleted|updated|saved|stored|granted|denied|rejected|accepted)\b/i.test(dw);
  // Copula + observable state ("the status label is green") names a
  // verifiable outcome; a fragment that drops the copula does not.
  if (!observable) observable = /\b(?:is|are|was|were|becomes?)\s+[a-z][a-z0-9_-]*\b/i.test(dw) && !/\b(?:is|are|was|were|becomes?)\s+(?:appropriate|proper|suitable|correct|adequate|reasonable|expected|normal|usual|magical|amazing|wonderful|fantastic|awesome|great|good|bad|perfect|beautiful|nice|lovely|excellent|superb|outstanding|impressive|useful|helpful|meaningful|clear|simple|easy|seamless|intuitive|friendly|effective|efficient|reliable|robust|happy|glad|pleased|satisfied|delighted|content|fine|ok|okay|ready|successful|successfully)\b/i.test(dw);
  // Terminal verbs name an observable end state ("The build
  // completes", "npm test exits"); generic verbs such as "runs"
  // with no object or value do not, nor does a terminal verb
  // followed by a pronoun object.
  if (!observable) observable = /\b[a-z][a-z0-9_-]*\s+(exits?|completes?|fails?|succeeds?)\b(?!\s+(it|this|that|them|these|those)\b)/i.test(dw);
  if (!observable) return false;
  const stop = new Set(["the", "system", "when", "then", "this", "that", "with", "from", "into", "over", "under"]);
  const dwTokens = new Set(dw.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !stop.has(w)));
  const linkedText = (t) => {
    if (typeof t !== "string" || isPlaceholder(t)) return false;
    if (t === dw) return true;
    // No single-token shortcut (a lone capitalized word such as
    // "Echo" links nothing): equality or >=2 shared tokens only.
    // A single shared word links two different outcomes about the
    // same component ("build completes" vs "build artifacts");
    // require at least two distinct content tokens of the doneWhen.
    const shared = new Set(t.toLowerCase().split(/[^a-z0-9]+/).filter((w) => dwTokens.has(w)));
    return shared.size >= 2;
  };
  // The phase links through any verifiable acceptance criterion that
  // concerns the doneWhen (equals it, equals the phase doneWhen, or
  // shares at least two content tokens with it). The acceptance
  // criteria themselves are validated verifiable in stageFieldsOk,
  // so this is the concrete check behind the doneWhen.
  const linkedCrit = (c) => {
    if (typeof c !== "string" || !verifiable(c)) return false;
    if (c === dw) return true;
    const shared = new Set(c.toLowerCase().split(/[^a-z0-9]+/).filter((w) => dwTokens.has(w)));
    return shared.size >= 2;
  };
  if (Array.isArray(p?.acceptanceCriteria) && p.acceptanceCriteria.some(linkedCrit)) return true;
  // The phase check itself must be a verifiable statement to link:
  // a bare label sharing words with the doneWhen ("status label
  // green") is not a concrete check of it.
  if (typeof p?.check === "string" && verifiable(p.check) && linkedText(p.check)) return true;
  const tests = Array.isArray(p?.tests) ? p.tests : [];
  for (const t of tests) {
    const txt = typeof t === "string" ? t : (t && typeof t === "object" && typeof t.command === "string" ? t.command : null);
    if (txt && linkedText(txt)) return true;
  }
  return false;
}

// Each acceptance criterion needs its OWN linked pass in
// validationResults, applied identically to input artifacts
// (authorizeApel) and produced artifacts (run structuralOk): a
// pass record for an unrelated check never satisfies a criterion,
// and one pass never covers two different criteria. Link forms
// are unambiguous only: the check equals the criterion text, or
// crit-N names the criterion by position.
function criteriaLinked(criteria, validationResults) {
  if (!Array.isArray(criteria) || !Array.isArray(validationResults)) return false;
  // Distinct record per criterion: one pass never covers two
  // criteria, not even two criteria with identical text.
  const used = new Set();
  return criteria.every((c, idx) => {
    const at = validationResults.findIndex((v, vi) => {
      if (used.has(vi) || !v || typeof v !== "object" || typeof v.check !== "string") return false;
      if (v.check === c) return true;
      const m = v.check.trim().match(/^crit-(\d+)$/i);
      return !!m && Number(m[1]) - 1 === idx;
    });
    if (at < 0) return false;
    used.add(at);
    return true;
  });
}

function stageFieldsOk(r, kind, trustedScripts = null) {
  // Stage-specific fields beyond the generic typed contract (applied to
  // produced artifacts AND to input artifacts at authorization time):
  // plan (Section 3) needs assumptions first, builder hours, phases
  // with done-when + per-phase acceptance, files, tests; review_record
  // (Section 4) needs a verifiable GGA gate proof bound to the subject
  // commit; release_record (Section 5) needs the manifest version plus
  // proof the built artifact serves the reviewed commit with passing
  // release checks.
  const nonEmpty = (a) => Array.isArray(a) && a.length > 0 && a.every((x) => typeof x === "string" && x.trim() !== "" && !isPlaceholder(x));
  if (kind === "research_note") return Array.isArray(r.claims) && r.claims.length > 0
    && r.claims.every((c) => c && typeof c === "object" && ["observed_fact", "owner_constraint", "agent_inference", "unsupported_assumption"].includes(c.claimKind)
      // Every claim carries a source (Section 2: kind and source),
      // plus per-kind fields: observed source+date, owner
      // decision+by+date, inference reasoning, unsupported label.
      && typeof c.claim === "string" && c.claim.trim() !== "" && !isPlaceholder(c.claim) && (typeof c.source === "string" && c.source.trim() !== "" && !isPlaceholder(c.source) || typeof c.provenance === "string" && c.provenance.trim() !== "" && !isPlaceholder(c.provenance))
      && (c.claimKind !== "observed_fact" || (typeof c.source === "string" && c.source.trim() !== "" && !isPlaceholder(c.source) && isIsoDate(c.date)))
      // Inferences must be grounded: a retrieved-evidence source or
      // an explicit basedOn list of claim/evidence references.
      // Provenance alone (model memory) never grounds an inference.
      && (c.claimKind !== "agent_inference" || ((typeof c.source === "string" && c.source.trim() !== "" && !isPlaceholder(c.source)) || (Array.isArray(c.basedOn) && c.basedOn.length > 0 && c.basedOn.every((b) => typeof b === "string" && b.trim() !== "" && !isPlaceholder(b)))))
      && (c.claimKind !== "owner_constraint" || (typeof c.decision === "string" && c.decision.trim() !== "" && !isPlaceholder(c.decision) && typeof c.decisionBy === "string" && c.decisionBy.trim() !== "" && !isPlaceholder(c.decisionBy) && isIsoDate(c.decisionDate)))
      && (c.claimKind !== "agent_inference" || (typeof c.reasoning === "string" && c.reasoning.trim() !== "" && !isPlaceholder(c.reasoning)))
      && (c.claimKind !== "unsupported_assumption" || c.labeledUnsupported === true || /unsupported|assumption/i.test(String(c.label ?? ""))));
  if (kind === "proposal") return Array.isArray(r.claims) && r.claims.length > 0
    && r.claims.every((c) => c && typeof c === "object" && ["observed_fact", "owner_constraint", "agent_inference", "unsupported_assumption"].includes(c.claimKind)
      // Every claim carries a source (Section 2: kind and source),
      // plus per-kind fields: observed source+date, owner
      // decision+by+date, inference reasoning, unsupported label.
      && typeof c.claim === "string" && c.claim.trim() !== "" && !isPlaceholder(c.claim) && (typeof c.source === "string" && c.source.trim() !== "" && !isPlaceholder(c.source) || typeof c.provenance === "string" && c.provenance.trim() !== "" && !isPlaceholder(c.provenance))
      && (c.claimKind !== "observed_fact" || (typeof c.source === "string" && c.source.trim() !== "" && !isPlaceholder(c.source) && isIsoDate(c.date)))
      && (c.claimKind !== "owner_constraint" || (typeof c.decision === "string" && c.decision.trim() !== "" && !isPlaceholder(c.decision) && typeof c.decisionBy === "string" && c.decisionBy.trim() !== "" && !isPlaceholder(c.decisionBy) && isIsoDate(c.decisionDate)))
      && (c.claimKind !== "agent_inference" || (typeof c.reasoning === "string" && c.reasoning.trim() !== "" && !isPlaceholder(c.reasoning)))
      && (c.claimKind !== "unsupported_assumption" || c.labeledUnsupported === true || /unsupported|assumption/i.test(String(c.label ?? ""))))
    && Array.isArray(r.alternatives) && r.alternatives.length >= 2 && r.alternatives.length <= 5
    && r.alternatives.every((a) => a && typeof a === "object" && typeof a.name === "string" && a.name.trim() !== "" && typeof a.rankingEvidence === "string" && a.rankingEvidence.trim().length >= 10 && !isPlaceholder(a.rankingEvidence) && /\b(would|will|if|when|unless|until)\b[^.]*\b(rank|drop|rise|fall|switch|prefer|move|win|lose|outrank|overtake|change|increase|decrease)\b/i.test(a.rankingEvidence) && /\b(metric|data|evidence|observed|measured|test|result|survey|users?|usage|error|crash|latency|conversion|revenue|cost|ask|asks|fail|fails|failing|ev-\d|\d+%|evidenceRef|source)\b/i.test(a.rankingEvidence))
    && new Set(r.alternatives.map((a) => String(a.name).trim().toLowerCase())).size === r.alternatives.length
    && r.alternatives.some((a) => /do nothing/i.test(a.name))
    && r.alternatives.some((a) => !/do nothing/i.test(a.name))
    && typeof r.feasibility === "string" && r.feasibility.trim() !== ""
    && r.requirementsProvenance && ["seen", "asked", "assumed"].every((k) => Array.isArray(r.requirementsProvenance[k])) && ["seen", "asked", "assumed"].some((k) => r.requirementsProvenance[k].length > 0) && ["seen", "asked", "assumed"].every((k) => r.requirementsProvenance[k].every((x) => typeof x === "string" && x.trim() !== ""))
    && r.weakestAssumption && typeof r.weakestAssumption.name === "string" && r.weakestAssumption.name.trim() !== ""
    && typeof r.weakestAssumption.experiment === "string" && r.weakestAssumption.experiment.trim() !== ""
    && isIsoDate(r.weakestAssumption.testBy);
  if (kind === "jobs_map") return Array.isArray(r.jobs) && r.jobs.length > 0
    && r.jobs.every((j) => j && typeof j === "object" && typeof j.job === "string" && j.job.trim() !== "" && typeof j.screen === "string" && j.screen.trim() !== "" && typeof j.question === "string" && j.question.trim() !== "" && typeof j.primaryAction === "string" && j.primaryAction.trim() !== "")
    && new Set(r.jobs.map((j) => String(j.job).trim().toLowerCase())).size === r.jobs.length
    && Array.isArray(r.screens) && r.screens.length > 0
    && r.screens.every((s) => s && typeof s === "object" && typeof s.name === "string" && s.name.trim() !== "" && Array.isArray(s.jobs) && s.jobs.length > 0 && s.jobs.every((j) => typeof j === "string" && j.trim() !== ""))
    && r.jobs.every((j) => r.screens.some((s) => s.name === j.screen && s.jobs.includes(j.job)))
    && r.screens.every((s) => s.jobs.every((jobName) => r.jobs.some((j) => j.job === jobName && j.screen === s.name)));
  if (kind === "plan") return planTextualFieldsOk(r) && nonEmpty(r.assumptions) && nonEmpty(r.files) && Array.isArray(r.tests) && r.tests.length > 0 && r.tests.every((x) => x && typeof x === "object" && typeof x.command === "string" && x.command.trim() !== "" && !isPlaceholder(x.command) && typeof x.environment === "string" && x.environment.trim() !== "" && !isPlaceholder(x.environment))
    && Array.isArray(r.sectionOrder) && r.sectionOrder.length === 4 && r.sectionOrder.map((s) => String(s).trim().toLowerCase()).join(",") === "assumptions,work breakdown,done-when,production tests approval"
    && r.files.every((f) => typeof f === "string" && f.trim() !== "" && !f.includes("*") && !f.includes("?") && !f.trim().endsWith("/") && !f.trim().endsWith("\\") && f.trim() !== "." && f.trim() !== ".." && /[a-zA-Z0-9]/.test(f.trim()))
    && typeof r.builderHours === "number" && Number.isFinite(r.builderHours) && r.builderHours > 0
    && Array.isArray(r.workBreakdown) && r.workBreakdown.length > 0
    && r.workBreakdown.every((w) => w && typeof w === "object" && typeof w.part === "string" && !isPlaceholder(w.part) && typeof w.hours === "number" && Number.isFinite(w.hours) && w.hours > 0 && (typeof w.tests === "string" ? (w.tests.trim() !== "" && !isPlaceholder(w.tests)) : Array.isArray(w.tests) && w.tests.length > 0 && w.tests.every((t) => typeof t === "string" ? (t.trim() !== "" && !isPlaceholder(t)) : (t && typeof t === "object" && typeof t.command === "string" && t.command.trim() !== "" && !isPlaceholder(t.command) && typeof t.environment === "string" && t.environment.trim() !== "" && !isPlaceholder(t.environment)))) && Array.isArray(w.acceptanceCriteria) && w.acceptanceCriteria.length > 0 && w.acceptanceCriteria.every((c) => verifiable(c)))
    && Array.isArray(r.dependencyOrder) && r.dependencyOrder.length > 0 && r.dependencyOrder.every((d) => typeof d === "string" && !isPlaceholder(d))
    && Math.abs(r.workBreakdown.reduce((sum, w) => sum + w.hours, 0) - r.builderHours) < 1e-9
    && Array.isArray(r.phases) && r.phases.length > 0
    && r.phases.every((p) => p && typeof p === "object" && (p.name === undefined || (typeof p.name === "string" && !isPlaceholder(p.name))) && typeof p.doneWhen === "string" && !isPlaceholder(p.doneWhen) && p.doneWhen.trim().split(/[^A-Za-z0-9]+/).filter((w) => w.length >= 3).length >= 2 && !p.doneWhen.trim().split(/[^A-Za-z0-9]+/).filter((w) => w.length >= 3).every((w) => ["everything", "done", "complete", "completed", "finished", "all", "the", "phase", "is"].includes(w.toLowerCase())) && !/\b(?:the phase|phase|work|everything|all work|task) is (?:done|complete|completed|finished)\b/i.test(p.doneWhen) && !/\bcompleted successfully\b/i.test(p.doneWhen) && !/\b(?:integration|implementation|development|work|task|phase) completed(?: successfully)?\b/i.test(p.doneWhen) && !/\b(?:later|eventually|someday|in the future|next time|afterwards|afterward)\b/i.test(p.doneWhen) && !/\b(?:improved|better|enhanced|optimized|streamlined|seamless|smoother|faster|easier) (?:user )?(?:experience|usability|flow|journey|interface|ui|ux)\b/i.test(p.doneWhen) && !/\bdelivered\b/i.test(p.doneWhen) && !/\b(?:is|are|was|were|feels?|looks?|seems?|appears?) (?:happy|glad|pleased|satisfied|delighted|content|fine|ok|okay|good|great|bad|amazing|wonderful|fantastic|awesome|perfect|beautiful|nice|lovely|excellent|superb|outstanding|impressive|magical)\b/i.test(p.doneWhen) && !/^\s*(?:wait|waiting|watch|see|look)(?:\s+for)?\b[^.]*$/i.test(p.doneWhen) && !/\b(?:shows?|displays?|renders?|returns?|produces?) (?:something|anything|whatever|nothing)\b/i.test(p.doneWhen) && /\b(exits?|returns?|produces?|yields?|shows?|renders?|displays?|becomes?|creates?|deletes?|updates?|saves?|stores?|sends?|receives?|denies|denied|grants?|granted|rejects?|rejected|accepts?|accepted|completes?|completed|disables?|disabled|enables?|enabled|visible|hidden|fails?|succeeds?|runs?|prints?|writes?|reads?|logs?|emits?|displayed|shown|is|are|was|were)\b/i.test(p.doneWhen) && p.doneWhen.trim().split(/\s+/).length >= 3 && /(\b(the|a|an)\s+\w+|\b\w+\s+(exits?|returns?|completes?|fails?|succeeds?)\b)/i.test(p.doneWhen) && doneWhenConcreteOk(p) && (p.status === undefined || p.status === "done" || p.status === "open")
      // A done phase is proven, not declared: doneWhenResult must be
      // a pass record linked to this phase's done-when criterion.
      && ((p.status ?? "open") !== "done" || (p.doneWhenResult === "pass" && typeof p.doneWhenEvidenceRef === "string" && p.doneWhenEvidenceRef.trim() !== "" && (Array.isArray(r.validationResults) ? r.validationResults.some((v) => v && typeof v === "object" && v.result === "pass" && v.check === p.doneWhen && v.evidenceRef === p.doneWhenEvidenceRef) : false)))
      && Array.isArray(p.acceptanceCriteria) && p.acceptanceCriteria.length > 0 && p.acceptanceCriteria.every((c) => verifiable(c)))
    // Done-when outcomes are ordered: once a phase is open, no later
    // phase may claim done — the current phase is the first open one.
    && (() => { let seenOpen = false; for (const ph of r.phases) { const st = ph.status ?? "open"; if (st === "open") seenOpen = true; else if (seenOpen) return false; } return true; })()
    && (r.currentPhase === undefined || (() => { const idx = r.phases.findIndex((ph) => (ph.status ?? "open") === "open"); const cur = r.phases.findIndex((ph) => ph.name === r.currentPhase); return idx === -1 ? r.phases.length === 0 : cur === idx; })())
    && Array.isArray(r.acceptanceCriteria) && r.acceptanceCriteria.every((c) => verifiable(c))
    && typeof r.touchesProduction === "boolean"
    && touchesProduction(r, trustedScripts) !== "undeclared";
  if (kind === "review_record") return r.gga && typeof r.gga === "object" && r.gga.status === "PASSED"
    && typeof r.gga.provider === "string" && r.gga.provider.trim() !== ""
    && typeof r.gga.runner === "string" && r.gga.runner.trim() !== ""
    && typeof r.gga.finishedAt === "string" && r.gga.finishedAt.trim() !== ""
    && typeof r.gga.commit === "string" && /^[0-9a-f]{7,40}$/i.test(r.gga.commit)
    && typeof r.gga.outputDigest === "string" && /^sha256:[0-9a-f]{64}$/i.test(r.gga.outputDigest)
    && r.gga.subjectCommit === r.gga.commit
    && r.brief && ["subject", "claimedOutcome", "constraints", "knownRisks", "antiSteering"].every((k) => typeof r.brief[k] === "string" && r.brief[k].trim() !== "") && /find what is wrong\b[^.!?\n"]{0,40}?\bdo not validate the author(?:['\u2019]s)?\s+framing\b/i.test(r.brief.antiSteering)
    // Only the default stopping rule is admitted: the severity
    // thresholds enforced below ARE that rule (zero INTRODUCED
    // above Low; zero High/Critical pre-existing). A declared
    // stricter rule ("zero findings") is never silently relaxed.
    // A declared stricter rule is admitted ONLY when the findings
    // satisfy it (checked against r.findings), so a stricter rule
    // that is met is honored and one that is not met denies.
    && typeof r.stoppingRule === "string" && (stoppingRuleDefaultOk(r.stoppingRule) || stoppingRuleStricterOk(r.stoppingRule, r.findings))
    // Q0 must be a full harm sentence (>= 10 chars, not a bare token
    // like "OK"): it states the damage to the person if this ships
    // wrong, one sentence.
    && typeof r.q0 === "string" && r.q0.trim().length >= 10 && !isPlaceholder(r.q0) && (r.q0.match(/[.!?]+(?=\s|$)/g) ?? []).length <= 1
    && Number.isInteger(r.round) && r.round >= 1
    && Array.isArray(r.findings) && r.findings.every((f) => f && typeof f.q0Impact === "string" && f.q0Impact.trim().length >= 10 && !isPlaceholder(f.q0Impact) && ["INTRODUCED", "PRE-EXISTING"].includes(f.origin) && typeof f.severity === "string" && ["low","medium","high","critical"].includes(f.severity.trim().toLowerCase()))
    && r.findings.every((f) => { const sev = f.severity.trim().toLowerCase(); return !(f.origin === "INTRODUCED" && ["medium","high","critical"].includes(sev)) && !(f.origin === "PRE-EXISTING" && ["high","critical"].includes(sev)); })
    && Array.isArray(r.evidenceRefs) && r.evidenceRefs.some((e) => typeof e === "string" && e.includes(r.gga.commit) && e.includes(r.gga.outputDigest.slice(7, 19)))
    && r.subject && typeof r.subject.log === "string" && r.subject.log.trim() !== "" && subDiffOk(r.subject) && typeof r.subject['status --porcelain -uall'] === "string"
    && (!subjectHasUntracked(r.subject['status --porcelain -uall']) || untrackedFingerprintOf(r.subject) !== null)
    && sameCommit(r.gga.commit, headCommitFromLog(r.subject.log))
  if (kind === "release_record") return typeof r.version === "string" && /^v\d+\.\d+\.\d+$/.test(r.version)
    && r.verification?.status === "passed"
    && typeof r.manifestPath === "string" && r.manifestPath.trim() !== ""
    && r.manifestVersion === r.version.slice(1)
    && typeof r.reviewedCommit === "string" && /^[0-9a-f]{7,40}$/i.test(r.reviewedCommit)
    && Array.isArray(r.evidenceRefs) && r.evidenceRefs.some((e) => typeof e === "string" && e.includes(r.reviewedCommit))
    && r.artifactProof && typeof r.artifactProof === "object" && r.artifactProof.reviewedCommit === r.reviewedCommit
    && typeof r.artifactProof.digest === "string" && /^sha256:[0-9a-f]{64}$/i.test(r.artifactProof.digest)
    && Array.isArray(r.evidenceRefs) && r.evidenceRefs.some((e) => typeof e === "string" && e.includes(r.artifactProof.digest.slice(7, 19)))
    && Array.isArray(r.releaseChecks) && r.releaseChecks.length > 0 && r.releaseChecks.every((c) => c && typeof c === "object" && typeof c.check === "string" && c.check.trim() !== "" && c.result === "pass" && typeof c.evidenceRef === "string" && c.evidenceRef.trim() !== "" && typeof c.exitCode === "number" && c.exitCode === 0 && typeof c.command === "string" && c.command.trim() !== "")
    && Array.isArray(r.hypothesisIds) && r.hypothesisIds.length > 0 && r.hypothesisIds.every((h) => typeof h === "string" && h.trim() !== "") && new Set(r.hypothesisIds.map((h) => h.trim())).size === r.hypothesisIds.length
    && typeof r.recommendationId === "string" && r.recommendationId.trim() !== ""
    && Array.isArray(r.omittedSuites) && r.omittedSuites.every((o) => o && typeof o === "object" && typeof o.suite === "string" && o.suite.trim() !== "" && typeof o.reason === "string" && o.reason.trim() !== "" && typeof o.returnTrigger === "string" && o.returnTrigger.trim() !== "")
    && typeof r.previewMessage === "string" && r.previewMessage.trim() !== "" && typeof r.goMessage === "string" && r.goMessage.trim() !== ""
    && r.omittedSuites.every((o) => r.previewMessage.includes(o.suite) && r.goMessage.includes(o.suite));
  return true;
}

function hasSkipDecision(list, skippedSteps) {
  // Structured skip approval: one entry per skipped phase declaring
  // skipsSteps covering that phase. Prose listing phases never counts.
  if (!skippedSteps || skippedSteps.length === 0) return true;
  return validOwnerDecisions(list) && skippedSteps.every((s) =>
    !list.some((d) => Array.isArray(d.skipsSteps) && d.skipsSteps.includes(s) && d.effect === "reject") && list.some((d) => Array.isArray(d.skipsSteps) && d.skipsSteps.includes(s) && d.effect === "authorize"));
}

// Typed artifact contract (R3-03/#24). Smallest useful shape:
// {kind, schemaVersion, id, provenance:{source,commit?,producedAt},
//  evidenceRefs[], verification:{status,checks[]}, ownerDecisions[],
//  acceptanceCriteria[], validationResults[]}
// priorArtifact (free text) is legacy display text only: it NEVER
// authorizes a step. Authorization requires a typed artifact.
export function authorizeApel(input, route) {
  const step = route?.step;
  // Script resolution is trusted-host data: only route-supplied
  // packageScripts count. Artifact/input packageScripts are claims
  // and never authorize locality.
  const trustedScripts = route?.packageScripts && typeof route.packageScripts === "object" ? route.packageScripts : null;
  const artifact = input?.artifact;
  const deny = (reason) => ({ authorized: false, step, reason });
  const requiredKind = REQUIRED_KIND[step] ?? null;
  if (!STEP_ORDER.includes(step)) return deny(`unknown step "${step}"`);
  if (requiredKind === null) return { authorized: true, step, reason: "no prerequisite" };
  if (!artifact || typeof artifact !== "object") {
    return deny(`missing typed artifact: step ${step} requires kind "${requiredKind}" (free-text priorArtifact never authorizes)`);
  }
  if (artifact.schemaVersion !== ARTIFACT_SCHEMA_VERSION) {
    return deny(`artifact schemaVersion ${artifact.schemaVersion} != ${ARTIFACT_SCHEMA_VERSION}`);
  }
  if (artifact.kind !== requiredKind && !(step === "Learn" && artifact.kind === "observations")) {
    return deny(`artifact kind "${artifact.kind}" does not feed step ${step} (requires "${requiredKind}")`);
  }
  if (typeof artifact.id !== "string" || artifact.id.trim() === "") {
    return deny("artifact missing stable id");
  }
  const prov = artifact.provenance;
  if (!prov || typeof prov.source !== "string" || prov.source.trim() === "" || typeof prov.producedAt !== "string" || prov.producedAt.trim() === "") {
    return deny("artifact missing provenance {source, producedAt}");
  }
  if (!Array.isArray(artifact.evidenceRefs) || artifact.evidenceRefs.length === 0 || artifact.evidenceRefs.some((r) => typeof r !== "string" || r.trim() === "")) {
    return deny("artifact missing input evidenceRefs");
  }
  const status = artifact.verification?.status;
  if (status !== "passed") {
    return deny(`artifact verification.status is "${status}", requires "passed"`);
  }
  if (!Array.isArray(artifact.verification?.checks) || artifact.verification.checks.length === 0
    || artifact.verification.checks.some((c) => !c || typeof c !== "object" || typeof c.check !== "string" || c.check.trim() === "" || c.result !== "pass")) {
    return deny("artifact missing passing verification.checks[] (each entry a pass record)");
  }
  // Every step with a prerequisite requires a recorded owner decision
  // naming the decider and date (contract: {decision, by, date}).
  if (!validOwnerDecisions(artifact.ownerDecisions, step)) {
    return deny(`step ${step} requires an ownerDecision affirmatively authorizing ${step} ({decision, by, date})`);
  }
  if (!Array.isArray(artifact.acceptanceCriteria) || artifact.acceptanceCriteria.length === 0 || artifact.acceptanceCriteria.some((c) => typeof c !== "string" || c.trim() === "") || !Array.isArray(artifact.validationResults) || artifact.validationResults.length === 0 || artifact.validationResults.some((v) => !v || typeof v !== "object" || typeof v.check !== "string" || v.check.trim() === "" || v.result !== "pass")) {
    return deny("artifact missing valid acceptanceCriteria/validationResults (each result must be a pass record)");
  }
  if (!criteriaLinked(artifact.acceptanceCriteria, artifact.validationResults)) {
    return deny("artifact validationResults must include a pass linked to each acceptance criterion (check equals the criterion text or crit-N names its position)");
  }
  // Production-touching plans are structurally valid at Build time:
  // owner production-test approval gates EXECUTION of those tests
  // (checked in run() entry), never production of the plan itself.
  // Production CONTACT (marker/targets) is not production TESTS:
  // approval is required only when the plan declares commands that
  // reach production. A touchesProduction:true plan with only local
  // tests enters Verify restricted (run() never grants scoped)
  // instead of facing an unsatisfiable empty-scope approval.
  // Production-test approval gates EXECUTION of the production
  // commands, never Verify entry: a plan declaring production tests
  // without (valid scoped) approval still enters Verify, and run()
  // holds the agent at no-production-tests. The scoped grant is
  // issued only after prodApprovalOf passes in run() (exact
  // artifactId + command scope, explicit reject prevails); absent,
  // blanket, mismatched, or rejected approval simply never grants.
  // Rejecting Verify here would block a review that can proceed
  // without ever running those tests.
  if (!stageFieldsOk(artifact, artifact.kind, trustedScripts)) {
    return deny(`artifact kind "${artifact.kind}" missing stage-specific fields for its contract`);
  }
  // Prior observations re-entering Learn append under the original
  // hypothesis IDs: the input must itself pass the observations
  // contract (validObservations against itself) — new observations
  // accumulate, old ones are never dropped by the gate.
  if (step === "Learn" && artifact.kind === "observations" && !validObservations(artifact, null)) {
    return deny("step Learn requires a valid prior observations artifact (dated observations under original hypothesis IDs, with verified releaseProof)");
  }
  // Learn (Section 6) starts only AFTER release with usage data: the
  // release_record must carry dated usage evidence, and the entered
  // input must name the released_with_data route. A bare release
  // record never admits Learn - including when inputKind is absent:
  // deriving the step from the artifact alone never substitutes for
  // the declared route.
  if (step === "Learn" && artifact.kind === "release_record") {
    const usage = Array.isArray(artifact.usageEvidence) ? artifact.usageEvidence : [];
    const hasDatedUsage = usage.length > 0 && usage.every((u) => u && typeof u === "object" && isIsoDate(u.date) && typeof u.evidenceRef === "string" && u.evidenceRef.trim() !== "");
    if (!hasDatedUsage) return deny("step Learn requires dated usageEvidence[] on the release_record (date + evidenceRef per entry)");
    if (input?.inputKind !== "released_with_data") return deny("step Learn requires inputKind \"released_with_data\"");
  }
  return { authorized: true, step, reason: "typed artifact verified" };
}

// Earliest enterable step for a typed artifact actually present.
function earliestEnterable(artifact) {
  const kind = artifact && typeof artifact === "object" ? artifact.kind : null;
  const step = kind && Object.hasOwn(FEEDS_STEP, kind) ? FEEDS_STEP[kind] : null;
  return step ? ROUTE_BY_STEP[step] : EARLIEST;
}

function routeForArtifact(input, natural, trustedScripts = null) {
  const required = REQUIRED_ARTIFACT[natural.step];
  if (required === null) return natural;
  if (authorizeApel(input, { step: natural.step, packageScripts: trustedScripts }).authorized) return natural;
  const fallback = earliestEnterable(input?.artifact);
  // Never jump past the natural step: an artifact feeding a later step
  // than the input kind names does not authorize skipping ahead
  // (ambiguity resolves to the earlier step, contracts Section 1).
  // Only fall back to an earlier enterable step the same artifact
  // authorizes; otherwise Discover.
  if (STEP_ORDER.indexOf(fallback.step) < STEP_ORDER.indexOf(natural.step) && authorizeApel(input, { step: fallback.step, packageScripts: trustedScripts }).authorized) return fallback;
  return ROUTE_BY_STEP.Discover;
}

// Executed local check record, shared by router and run() gate: a
// no-behavior-surface local check with a pass result and evidence.
// Placeholder checks and non-local environments never qualify.
function executedLocalCheck(lc, trustedScripts = null) {
  if (!lc || typeof lc.check !== "string") return false;
  // Bypass admits ONE command only: "node --test && node --test"
  // is two executions, never a single local check. Quote-aware:
  // a separator inside a quoted pattern value is data, not a
  // second command.
  if (splitCommandSegments(lc.check).length !== 1) return false;
  // A self-declared "local" check whose command reaches production
  // (URL, publish/deploy, opaque script) never qualifies for bypass.
  const probe = { touchesProduction: false, tests: [lc.check] };
  if (touchesProduction(probe, trustedScripts) !== false) return false;
  return lc.noBehaviorSurface === true && lc.check.trim() !== "" && !isPlaceholder(lc.check)
    && lc.result === "pass" && typeof lc.evidenceRef === "string" && lc.evidenceRef.trim() !== ""
    && (lc.environment === undefined || lc.environment === "local")
    && typeof lc.durationSeconds === "number" && Number.isFinite(lc.durationSeconds) && lc.durationSeconds >= 0 && lc.durationSeconds <= 60;
}

// Pure router: same input -> same output. Ambiguity resolves to the earlier
// step (Discover). Routing is NOT authorization: routeApel selects the
// step the typed artifact present can enter; run() additionally calls
// authorizeApel and refuses to execute an unauthorized phase.
// The one-minute bypass enters at Verify only for a single local check
// with no behavior surface change (oneMinuteCheck:true AND
// behaviorChange:false), recording exactly the steps skipped; it can
// never authorize Launch/Learn or skip Verify's own plan prerequisite —
// Verify via bypass still requires a typed plan artifact at run() time
// unless the change is marked noBehaviorSurface (see authorizeApel
// bypass path in run). Legacy priorArtifact text never routes or
// authorizes; it is display-only context for the agent prompt.
export function routeApel(input, routeContext) {
  // Script resolution arrives only via the trusted route context
  // (route.packageScripts), the same channel authorizeApel uses.
  // Input JSON never carries trusted scripts; without them npm
  // scripts classify as non-local (fail closed).
  const trustedScripts = routeContext?.packageScripts && typeof routeContext.packageScripts === "object" ? routeContext.packageScripts : null;
  const key = input?.inputKind;
  // Present-but-invalid inputKind (empty or non-string) is ambiguous
  // input: distinguish it from an absent key and floor to Discover,
  // never deriving a later step from the artifact.
  if (input !== null && typeof input === "object" && "inputKind" in input && !(typeof key === "string" && key.trim() !== "")) return { ...EARLIEST, skipped: [] };
  // Unknown inputKind (present but not a known route) is ambiguous
  // input: the router chooses the earlier step, Discover, even when a
  // typed artifact is present. Only an absent inputKind derives the
  // natural step from the artifact.
  if (typeof key === "string" && key.trim() !== "" && !Object.hasOwn(ROUTES, key)) return { ...EARLIEST, skipped: [] };
  // No inputKind: derive the step from the typed artifact present (it is
  // the sole required input of the next phase), else earliest step.
  const natural = typeof key === "string" && Object.hasOwn(ROUTES, key) ? ROUTES[key]
    : input?.artifact !== undefined ? earliestEnterable(input.artifact) : EARLIEST;
  const hasTyped = input?.artifact !== undefined;
  const route = hasTyped ? routeForArtifact(input, natural, trustedScripts) : EARLIEST;
  // Bypass skips every step before Verify that the natural route would
  // have taken (from the earliest step), never a subset: the owner
  // decision must approve all of them.
  const wouldSkip = STEP_ORDER.slice(0, VERIFY_INDEX);
  // Bypass needs an affirmative skip decision naming the phases it
  // skips: in the typed plan artifact (plan path) or in localCheck.
  const planSkipDecision = hasSkipDecision(input?.artifact?.ownerDecisions, wouldSkip);
  const lc = input?.localCheck;
  const localCheckOk = executedLocalCheck(lc, trustedScripts)
    && hasSkipDecision(lc.ownerDecision ? [lc.ownerDecision] : [], wouldSkip);
  const planTests = Array.isArray(input?.artifact?.tests) ? input.artifact.tests : [];
  // Every test command the plan declares (tests[] AND
  // workBreakdown[].tests) must coincide with the single executed
  // local check: a plan declaring further distinct tests can never
  // bypass after only one of them ran (Round 151).
  const planCommandOf = (t) => typeof t === "string" ? t : (t && typeof t.command === "string" ? t.command : null);
  const breakdownRaw = Array.isArray(input?.artifact?.workBreakdown) ? input.artifact.workBreakdown.flatMap((w) => (w && typeof w.tests === "string" ? [w.tests] : (Array.isArray(w?.tests) ? w.tests : []))) : [];
  const allPlanCommands = [...planTests, ...breakdownRaw].map(planCommandOf).filter((c) => typeof c === "string" && c.trim() !== "").map((c) => c.trim());
  const planSingleCheck = allPlanCommands.length > 0 && allPlanCommands.every((c) => c === allPlanCommands[0]) && touchesProduction(input.artifact, trustedScripts) === false && splitCommandSegments(allPlanCommands[0]).length === 1;
  const localExecuted = executedLocalCheck(lc, trustedScripts);
  const planTestCommand = allPlanCommands.length > 0 ? allPlanCommands[0] : null;
  const localMatchesPlanTest = Boolean(lc) && planTestCommand !== null && typeof lc.check === "string" && lc.check.trim() === planTestCommand && allPlanCommands.every((c) => c === lc.check.trim());
  // Typed-plan branch: a valid single-local-test plan with its own
  // skip decision bypasses ONLY with an executed localCheck record
  // (result, evidenceRef, measured duration) matching the plan
  // test and carrying its own skip ownerDecision (verified in
  // run() like every relied-upon decision) — a plan alone is
  // never execution evidence.
  const lcRejectsSkip = Boolean(lc?.ownerDecision) && Array.isArray(lc.ownerDecision.skipsSteps) && lc.ownerDecision.effect === "reject" && lc.ownerDecision.skipsSteps.some((s) => wouldSkip.includes(s));
  const planOk = authorizeApel(input, { step: "Verify", packageScripts: trustedScripts }).authorized && planSkipDecision && planSingleCheck && Boolean(localExecuted) && localMatchesPlanTest
    && hasSkipDecision(lc?.ownerDecision ? [lc.ownerDecision] : [], wouldSkip)
    // A reject in EITHER source prevails over the other's authorize:
    // joint decisions are checked together (Round 161).
    && !((input?.artifact?.ownerDecisions ?? []).some((d) => d && Array.isArray(d.skipsSteps) && d.effect === "reject" && d.skipsSteps.some((s) => wouldSkip.includes(s))) || lcRejectsSkip);
  const unknownKind = typeof key === "string" && key.trim() !== "" && !Object.hasOwn(ROUTES, key);
  const bypassKindOk = !("inputKind" in (input ?? {})) || (typeof key === "string" && Object.hasOwn(ROUTES, key));
  // With a typed plan present, the bypass requires its single test
  // to match the executed local check; a standalone localCheck
  // bypass (no artifact) remains available. A multi-test or
  // mismatching plan can never ride the standalone-check path.
  const planPresentBypassOk = !input?.artifact || (planSingleCheck && authorizeApel(input, { step: "Verify", packageScripts: trustedScripts }).authorized && !(input?.artifact.ownerDecisions ?? []).some((d) => d && Array.isArray(d.skipsSteps) && d.effect === "reject" && d.skipsSteps.some((s) => wouldSkip.includes(s))) && (!lc || (localMatchesPlanTest && Boolean(localExecuted))));
  const bypassOk = bypassKindOk && !unknownKind && input?.oneMinuteCheck === true && input?.behaviorChange === false && ((localCheckOk && planPresentBypassOk) || (planOk && !lcRejectsSkip));
  if (bypassOk) {
    // Bypass applies also when the natural route is already Verify
    // (valid plan): skipped phases are recorded exactly and run()
    // verifies the executed local check before entering Verify.
    return {
      step: "Verify",
      artifact: ROUTE_BY_STEP.Verify.artifact,
      skipped: wouldSkip,
    };
  }
  return { step: route.step, artifact: route.artifact, skipped: [] };
}

// WCB Wave A adapter (docs/apel/capability-matrix.md, ADR 0003):
// pi-extensible-workflows 6.4.0 passes a frozen native-only context
// (agent, shell, tools, prompt, phase, ...) and none of the trusted
// ctx.* capabilities this gate consumes. This composition stays
// inside the trusted extension code: missing capabilities are
// derived only from host channels (ctx.shell fixed commands,
// ctx.tools discovery calls, on-disk package.json) and only where
// the derivation is a real host-side enforcement or verification.
// Everything else stays absent, so the fail-closed gates below deny
// exactly as before. Native ctx capabilities always win.
// shortcut: package.json is read synchronously from disk because the
// gate calls resolvePackageScripts() without await; upgrade to a
// journaled ctx.shell derivation if PEW ever awaits it.
function shellText(ctx, command) {
  return (async () => {
    const res = await ctx.shell(command);
    if (!res || res.exitCode !== 0 || typeof res.stdout !== "string") throw new Error(`host shell failed: ${command}`);
    return res.stdout;
  })();
}
function stripOneEol(text) {
  return text.endsWith("\r\n") ? text.slice(0, -2) : text.endsWith("\n") ? text.slice(0, -1) : text;
}
async function gitSubjectFromShell(ctx) {
  try {
    const log = stripOneEol(await shellText(ctx, "git log -1 --format=%H %s"));
    const diff = stripOneEol(await shellText(ctx, "git diff"));
    const cached = stripOneEol(await shellText(ctx, "git diff --cached"));
    const status = stripOneEol(await shellText(ctx, "git status --porcelain -uall"));
    const subject = { log, diff, "diff --cached": cached, "status --porcelain -uall": status };
    if (subjectHasUntracked(status)) {
      const listed = await shellText(ctx, "git ls-files --others --exclude-standard -z");
      const paths = listed.split("\0").filter(Boolean).sort();
      const cwd = typeof ctx?.run?.cwd === "string" ? ctx.run.cwd : process.cwd();
      const hash = createHash("sha256");
      for (const p of paths) {
        hash.update(p);
        hash.update("\0");
        hash.update(readFileSync(join(cwd, p)));
        hash.update("\0");
      }
      subject.untrackedFingerprint = hash.digest("hex");
    }
    return subject;
  } catch { return undefined; }
}
function packageScriptsFromDisk(ctx) {
  try {
    const cwd = typeof ctx?.run?.cwd === "string" ? ctx.run.cwd : process.cwd();
    const pkg = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
    const scripts = pkg?.scripts;
    if (!scripts || typeof scripts !== "object" || Array.isArray(scripts)) return undefined;
    if (!Object.values(scripts).every((v) => typeof v === "string")) return undefined;
    return scripts;
  } catch { return undefined; }
}
function discoveredUrls(raw) {
  const text = typeof raw === "string" ? raw : JSON.stringify(raw ?? "");
  const urls = [];
  for (const m of text.matchAll(/https?:\/\/[^\s"'\\\])}>,]+/g)) {
    const url = m[0].replace(/[.,;]+$/, "");
    try { const u = new URL(url); if (u.protocol === "http:" || u.protocol === "https:") { if (!urls.includes(url)) urls.push(url); } } catch { /* skip */ }
    if (urls.length >= 10) break;
  }
  return urls;
}
function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}
async function piDataSearchBin(ctx) {
  const envBin = process.env.APEL_PI_DATA_SEARCH_BIN;
  if (typeof envBin === "string" && envBin.trim() !== "") return envBin.trim();
  try {
    const found = stripOneEol(await shellText(ctx, "command -v pi-data-search")).trim();
    if (found !== "") return found;
  } catch { /* fall through */ }
  try {
    const home = process.env.HOME ?? "";
    const candidate = `${home}/.agents/skills/pi-data-search/bin/search.mjs`;
    await shellText(ctx, `test -f ${shellQuote(candidate)}`);
    return candidate;
  } catch { return undefined; }
}
function dataSearchDenied(message) {
  const err = new Error(`APEL authorization denied for step Discover: ${message}`);
  err.code = "APEL_NOT_AUTHORIZED";
  err.step = "Discover";
  return err;
}
function parseToolBundle(raw) {
  // pi-data-search tools return {content:[{type:"text",text:JSON}],
  // details}; the PEW tools bridge may pass that object through or
  // unwrap it. Accept the documented shapes only.
  if (typeof raw === "string") { try { return JSON.parse(raw); } catch { return null; } }
  if (!raw || typeof raw !== "object") return null;
  if (Array.isArray(raw.records)) return raw;
  const text = raw.content?.[0]?.text;
  if (typeof text === "string") { try { return JSON.parse(text); } catch { return null; } }
  return null;
}
function validRecordUrls(records) {
  const urls = [];
  for (const r of records) {
    const raw = r?.citation?.url ?? r?.url;
    if (typeof raw !== "string") continue;
    try {
      const u = new URL(raw);
      if ((u.protocol === "http:" || u.protocol === "https:") && u.username === "" && u.password === "" && !urls.includes(raw)) urls.push(raw);
    } catch { /* skip invalid record */ }
  }
  return urls;
}
async function dataSearchFromTools(ctx, query) {
  if (typeof query !== "string" || query.trim() === "") throw dataSearchDenied("ctx.dataSearch (pi-data-search) is required for research execution");
  // Canonical path (approach A, pi-data-search#38): the native
  // research_search tool owns discovery, provider routing, budgets,
  // and evidence handling. APEL consumes retrieved records only.
  const researchTool = ctx?.tools?.research_search;
  if (typeof researchTool === "function") {
    let bundle = null;
    try { bundle = parseToolBundle(await researchTool({ query, maxCandidates: 5 })); }
    catch (e) { throw dataSearchDenied(`research_search failed: ${String(e?.message ?? e).slice(0, 200)}`); }
    if (!bundle || !Array.isArray(bundle.records)) throw dataSearchDenied("research_search returned an invalid evidence payload");
    const refs = validRecordUrls(bundle.records);
    if (refs.length === 0) throw dataSearchDenied(`research_search returned no valid evidence records (status=${String(bundle.status ?? "unknown")}, code=${String(bundle.code ?? "none")})`);
    const records = bundle.records.filter((r) => validRecordUrls([r]).length === 1);
    return { refs, records, failures: Array.isArray(bundle.failures) ? bundle.failures : [], provider: typeof bundle.discovery?.provider === "string" ? bundle.discovery.provider : "pi-data-search", source: "pi-data-search:research_search" };
  }
  // Transitional fallback (approach E): discovery URLs from session
  // tools, evidence shaping via the pi-data-search CLI. Used only
  // when research_search is absent from the session.
  let urls = [];
  let provider;
  const toolFailures = [];
  for (const name of ["exa", "web_search"]) {
    const tool = ctx?.tools?.[name];
    if (typeof tool !== "function") { toolFailures.push(`${name}: unavailable`); continue; }
    try {
      urls = discoveredUrls(await tool({ query }));
      if (urls.length > 0) { provider = name; break; }
      toolFailures.push(`${name}: no URLs in result`);
    } catch (e) { urls = []; toolFailures.push(`${name}: ${String(e?.message ?? e).slice(0, 200)}`); }
  }
  if (urls.length === 0) throw dataSearchDenied(`no host discovery tool (exa/web_search) returned URLs for pi-data-search [${toolFailures.join("; ")}]`);
  if (typeof ctx?.shell !== "function") throw dataSearchDenied("pi-data-search evidence shaping requires ctx.shell (host CLI)");
  const bin = await piDataSearchBin(ctx);
  if (bin === undefined) throw dataSearchDenied("pi-data-search CLI not resolvable (APEL_PI_DATA_SEARCH_BIN, PATH, or ~/.agents/skills/pi-data-search/bin/search.mjs)");
  const urlArgs = urls.map((u) => `--url ${shellQuote(u)}`).join(" ");
  let out;
  try { out = await shellText(ctx, `node ${shellQuote(bin)} --json --max-results 10 --max-chars 12000 ${urlArgs}`); }
  catch { throw dataSearchDenied("pi-data-search CLI failed to produce evidence records"); }
  let parsed;
  try { parsed = JSON.parse(out); } catch { throw dataSearchDenied("pi-data-search CLI output was not JSON evidence"); }
  if (!parsed || !Array.isArray(parsed.records) || parsed.records.length === 0) throw dataSearchDenied("pi-data-search returned no evidence records");
  const records = parsed.records.filter((r) => validRecordUrls([r]).length === 1);
  const refs = validRecordUrls(records);
  if (refs.length === 0) throw dataSearchDenied("pi-data-search returned no records with valid URLs");
  return { refs, records, failures: Array.isArray(parsed.failures) ? parsed.failures : [], provider, source: "pi-data-search" };
}
export function composeCapabilities(ctx, stepRef) {
  if (!ctx || typeof ctx !== "object") return ctx;
  const out = { ...ctx };
  const hasShell = typeof ctx.shell === "function";
  if (typeof ctx.resolvePackageScripts !== "function") out.resolvePackageScripts = () => packageScriptsFromDisk(ctx);
  if (typeof ctx.gitSubject !== "function" && hasShell) out.gitSubject = () => gitSubjectFromShell(ctx);
  if (typeof ctx.dataSearch !== "function" && (hasShell || ctx.tools)) out.dataSearch = (q) => dataSearchFromTools(ctx, q);
  // Restriction composition is enforcement, not attestation: it is
  // derived only for Discover, by narrowing the child tool ceiling
  // to read-only inspection tools before ctx.agent runs. Every other
  // step, and every publish grant, stays absent (fail closed).
  if (typeof ctx.restrictPublishCapability !== "function" || typeof ctx.restrictTestCapability !== "function") {
    if (typeof ctx.restrictPublishCapability !== "function") {
      out.restrictPublishCapability = async (mode) => stepRef.step === "Discover" && mode === "none";
    }
    if (typeof ctx.restrictTestCapability !== "function") {
      out.restrictTestCapability = async (mode) => stepRef.step === "Discover" && mode === "no-production-tests";
    }
    const origAgent = ctx.agent;
    if (typeof origAgent === "function") {
      // Intersect, never replace: the Discover ceiling can only
      // narrow a caller ceiling, never widen it. Caller tools are
      // filtered to the read-only allowlist; caller exclusions are
      // unioned with the write-capable tools.
      const DISCOVER_TOOLS = ["read", "grep", "find", "ls"];
      const DISCOVER_EXCLUDE = ["bash", "write", "edit"];
      const narrowOpts = (opts) => {
        const base = opts && typeof opts === "object" ? opts : {};
        // Malformed ceilings fail closed: silently defaulting a
        // non-array tools/excludeTools would hide caller errors.
        // Undefined means "no caller ceiling" (Discover default);
        // an explicit empty array stays empty.
        if (base.tools !== undefined && !Array.isArray(base.tools)) {
          const err = new Error("APEL agent options invalid: tools must be an array when provided");
          err.code = "APEL_INVALID_OPTIONS";
          throw err;
        }
        if (base.excludeTools !== undefined && !Array.isArray(base.excludeTools)) {
          const err = new Error("APEL agent options invalid: excludeTools must be an array when provided");
          err.code = "APEL_INVALID_OPTIONS";
          throw err;
        }
        const callerTools = Array.isArray(base.tools) ? base.tools.filter((t) => DISCOVER_TOOLS.includes(t)) : DISCOVER_TOOLS;
        const callerExclude = Array.isArray(base.excludeTools) ? base.excludeTools.filter((t) => typeof t === "string") : [];
        return { ...base, tools: callerTools, excludeTools: [...new Set([...callerExclude, ...DISCOVER_EXCLUDE])] };
      };
      const narrow = () => stepRef.step === "Discover" && (typeof ctx.restrictPublishCapability !== "function" || typeof ctx.restrictTestCapability !== "function");
      const wrapped = async (promptText, options) => origAgent(promptText, narrow() ? narrowOpts(options) : options);
      if (typeof origAgent.create === "function") {
        // agent.create must not become a narrowing bypass: created
        // handles lock their tool ceiling at create time (send-only
        // options afterwards), so apply the same narrowing here.
        wrapped.create = (createOpts) => origAgent.create(narrow() ? narrowOpts(createOpts) : createOpts);
      }
      out.agent = wrapped;
    }
  }
  return out;
}

export const apelLifecycle = {
  description:
    "Route an APEL input kind to its next lifecycle step and run one agent for that step's artifact.",
  input: {
    type: "object",
    properties: {
      inputKind: { type: "string" },
      task: { type: "string" },
      priorArtifact: { type: "string" },
      artifact: { type: "object" },
      oneMinuteCheck: { type: "boolean" },
      behaviorChange: { type: "boolean" },
      stoppingRule: { type: "string" },
      localCheck: { type: "object" },
    },
    additionalProperties: false,
  },
  output: {
    type: "object",
    properties: {
      step: { type: "string" },
      artifact: { type: "string" },
      skipped: { type: "array", items: { type: "string" } },
      result: {},
      research: {},
    },
    required: ["step", "artifact", "skipped", "result"],
    additionalProperties: false,
  },
  async run(input, ctx) {
    const stepRef = { step: null };
    ctx = composeCapabilities(ctx, stepRef);
    // Routing must see the same trusted script resolution as the
    // authorization gate below: resolve once from the trusted host
    // channel (ctx), never from the input artifact.
    // ONLY the trusted workflow context resolves package scripts.
    // Missing/failed resolution classifies npm scripts as non-local
    // (production path): input-supplied scripts are never trusted.
    const runTrustedScripts = (() => {
      try {
        const fromCtx = typeof ctx?.resolvePackageScripts === "function" ? ctx.resolvePackageScripts() : undefined;
        return fromCtx && typeof fromCtx === "object" ? fromCtx : null;
      } catch { return null; }
    })();
    const { step, artifact: artifactName, skipped } = routeApel(input, { packageScripts: runTrustedScripts });
    stepRef.step = step;
    // Authorization gate: routing never executes by itself. Discover
    // needs no prerequisite; every later step needs a typed artifact
    // verified by authorizeApel. Bypass (Verify only, behaviorChange
    // false) still requires either a typed plan OR an explicit
    // no-behavior-surface local check record in input.localCheck.
    // Package script resolution comes from the trusted host channel
    // (ctx.resolvePackageScripts), never from the input artifact.
    const trustedScripts = runTrustedScripts;
    let auth = authorizeApel(input, { step, packageScripts: trustedScripts });
    if (!auth.authorized && step === "Verify" && skipped.length > 0 && !input?.artifact) {
      const lc = input?.localCheck;
      const od = lc?.ownerDecision;
      // Same executed-local-check validation as the router: no
      // placeholder checks, no non-local environments. The fallback
      // never overrides a denied typed plan present in the input.
      if (executedLocalCheck(lc, trustedScripts) && hasSkipDecision(od ? [od] : [], skipped)) {
        auth = { authorized: true, step, reason: "one-minute bypass: recorded no-behavior-surface local check" };
      }
    }
    if (!auth.authorized) {
      const err = new Error(`APEL authorization denied for step ${step}: ${auth.reason}`);
      err.code = "APEL_NOT_AUTHORIZED";
      err.step = step;
      throw err;
    }
    // Launch (GGA gate) additionally requires the trusted workflow
    // context to confirm the review_record against the live GGA run:
    // this pure gate never executes GGA, so a receipt-shaped artifact
    // alone never authorizes Launch execution. The verifier comes from
    // ctx (trusted host channel), never from the JSON input.
    let launchSubject;
    if (step === "Launch") {
      const verifier = ctx?.verifyGga;
      let verified = false;
      try { verified = typeof verifier === "function" && Boolean(await verifier(input.artifact)); } catch { verified = false; }
      if (!verified) {
        const err = new Error("APEL authorization denied for step Launch: ctx.verifyGga(artifact) did not confirm the GGA receipt against the live run");
        err.code = "APEL_NOT_AUTHORIZED";
        err.step = step;
        throw err;
      }
      // The review subject must come from Git, not the author's
      // summary: the INPUT record's log/diff/status must exactly
      // match the workflow-computed subject from ctx.gitSubject().
      let subjectOk = false;
      try {
        const expected = typeof ctx?.gitSubject === "function" ? await ctx.gitSubject() : undefined;
        launchSubject = expected;
        const actual = input?.artifact?.subject;
        subjectOk = Boolean(expected && actual && typeof expected.log === "string" && expected.log.trim() !== ""
          && briefSubjectMatches(input?.artifact?.brief?.subject, expected.log)
          && actual.log === expected.log
          && sameSubDiff(expected, actual)
          && typeof expected['status --porcelain -uall'] === "string"
          && actual['status --porcelain -uall'] === expected['status --porcelain -uall']
          && (!subjectHasUntracked(expected['status --porcelain -uall']) || (untrackedFingerprintOf(expected) !== null && actual.untrackedFingerprint === untrackedFingerprintOf(expected))));
      } catch { subjectOk = false; }
      if (!subjectOk) {
        const err = new Error("APEL authorization denied for step Launch: review subject does not match the workflow-computed git log/diff/status --porcelain -uall output");
        err.code = "APEL_NOT_AUTHORIZED";
        err.step = step;
        throw err;
      }
    }
    // Owner decisions recorded in the artifact are claims, not proof of
    // origin: the trusted workflow context must confirm them against a
    // trusted source before any step executes on their authority.
    // Decisions relied upon are verified explicitly: the artifact
    // decisions authorizing this step, any production-test
    // authorization, and the bypass localCheck decision. The verifier
    // receives exactly those decisions (never trusted bulk claims).
    {
      const relied = [];
      if (Array.isArray(input?.artifact?.ownerDecisions)) {
        for (const d of input.artifact.ownerDecisions) {
          if (d && (d.authorizesStep === step || (d.authorizesProductionTests === true && input?.artifact?.productionTestsAuthorized === true) || (Array.isArray(d.skipsSteps) && d.skipsSteps.length > 0 && d.effect === "authorize" && skipped.length > 0 && d.skipsSteps.some((x) => skipped.includes(x))))) relied.push(d);
        }
      }
      if (step === "Verify" && skipped.length > 0 && input?.localCheck?.ownerDecision) relied.push(input.localCheck.ownerDecision);
      // Verify ONLY the decisions this step relies on. Unrelated
      // decisions in the input never gate entry (Discover needs no
      // prerequisite): without relied-upon decisions, no trusted
      // confirmation is required.
      if (relied.length > 0) {
        const toVerify = relied;
        let decisionsOk = false;
        try { decisionsOk = typeof ctx?.verifyOwnerDecision === "function" && Boolean(await ctx.verifyOwnerDecision(toVerify)); } catch { decisionsOk = false; }
        if (!decisionsOk) {
          const err = new Error(`APEL authorization denied for step ${step}: ctx.verifyOwnerDecision did not confirm the relied-upon owner decisions against a trusted source`);
          err.code = "APEL_NOT_AUTHORIZED";
          err.step = step;
          throw err;
        }
      }
    }
    // Discover research MUST go through pi-data-search (trusted ctx
    // channel), never a generic agent: without ctx.dataSearch the step
    // is denied before any agent runs.
    if (step === "Discover" && typeof ctx?.dataSearch !== "function") {
      const err = new Error("APEL authorization denied for step Discover: ctx.dataSearch (pi-data-search) is required for research execution");
      err.code = "APEL_NOT_AUTHORIZED";
      err.step = step;
      throw err;
    }
    // Bypass execution additionally requires the trusted workflow
    // context to confirm the local check REALLY ran: result and
    // evidenceRef in the input are claims, like owner decisions.
    if (step === "Verify" && skipped.length > 0 && !input?.localCheck && input?.artifact?.kind === "plan") {
      // Plan-only bypass has no executed-check record to verify:
      // a plan is intent, never execution evidence (result,
      // evidenceRef, measured duration). Route may have admitted
      // a plan branch, but execution still requires the real
      // executed local check — deny without it (fail closed).
      const err = new Error("APEL authorization denied for step Verify: plan-bypass requires an executed localCheck record (result, evidenceRef, measured durationSeconds) verified by ctx.verifyLocalCheck");
      err.code = "APEL_NOT_AUTHORIZED";
      err.step = step;
      throw err;
    }
    if (step === "Verify" && skipped.length > 0 && input?.localCheck) {
      let lcVerified = false;
      try { lcVerified = typeof ctx?.verifyLocalCheck === "function" && Boolean(await ctx.verifyLocalCheck(input.localCheck)); } catch { lcVerified = false; }
      if (!lcVerified) {
        const err = new Error("APEL authorization denied for step Verify: ctx.verifyLocalCheck(localCheck) did not confirm the local check ran against a trusted source");
        err.code = "APEL_NOT_AUTHORIZED";
        err.step = step;
        throw err;
      }
    }
    // Learn entry: the release itself and the usage provenance must be
    // confirmed by the trusted workflow context, not shape alone.
    // Re-entry with observations carries releaseProof in the artifact:
    // verifyRelease confirms that proof, never an absent release_record.
    if (step === "Learn") {
      let releaseOk = false;
      try { releaseOk = typeof ctx?.verifyRelease === "function" && Boolean(await ctx.verifyRelease(input.artifact)); } catch { releaseOk = false; }
      if (!releaseOk) {
        const err = new Error("APEL authorization denied for step Learn: ctx.verifyRelease(artifact) did not confirm the release and its dated usage evidence");
        err.code = "APEL_NOT_AUTHORIZED";
        err.step = step;
        throw err;
      }
    }
    // The stopping rule is declared BEFORE the review runs, never
    // after it concludes: at Verify the host fixes the rule (the
    // input's declared rule when it passes the default/stricter
    // gate, else the default) and passes it to the agent in the
    // prompt, then compares the produced record against it. A rule
    // invented after the findings are known can never be honored.
    const canonicalRule = (r) => String(r ?? "").trim().toLowerCase().replace(/[^a-z0-9/]+/g, " ").replace(/\s+/g, " ").trim();
    const DEFAULT_RULE = "zero introduced findings above low and zero high/critical of any age";
    // A declared rule the parser does not support is DENIED, never
    // silently replaced by the default: substituting the default
    // would let the review pass without satisfying the declared
    // (possibly stricter) criterion. Only an absent rule defaults.
    if (step === "Verify" && input?.stoppingRule !== undefined && !(typeof input.stoppingRule === "string" && input.stoppingRule.trim() !== "" && (stoppingRuleDefaultOk(input.stoppingRule) || stoppingRuleStricterOk(input.stoppingRule, [])))) {
      const err = new Error(`APEL authorization denied for step Verify: declared stoppingRule "${String(input.stoppingRule).slice(0, 80)}" is not a supported formulation (default or stricter); refusing to substitute the default rule`);
      err.code = "APEL_NOT_AUTHORIZED";
      err.step = step;
      throw err;
    }
    const declaredRule = step === "Verify" && typeof input?.stoppingRule === "string" && input.stoppingRule.trim() !== "" ? canonicalRule(input.stoppingRule) : (step === "Verify" ? DEFAULT_RULE : "");
    // Prompt qualification: the typed artifact is "verified" only
    // when authorizeApel admitted it for this step; bypass/floored
    // inputs pass it as unverified context, never as verified.
    // "verified" means a typed prerequisite was actually validated:
    // Discover (no prerequisite) never labels a presented artifact
    // verified; with no artifact there is nothing to verify.
    const artifactVerified = (REQUIRED_KIND[step] ?? null) !== null
      && authorizeApel(input, { step, packageScripts: trustedScripts }).authorized;
    const research = step === "Discover" ? await ctx.dataSearch(typeof input?.task === "string" ? input.task : "") : undefined;
    const gitSubject = step === "Verify" ? await ctx?.gitSubject?.() : undefined;
    // Verify never starts the review without a valid computed
    // git subject: log + status are the minimum shape (Round 161).
    if (step === "Verify" && !(gitSubject && typeof gitSubject === "object" && typeof gitSubject.log === "string" && gitSubject.log.trim() !== "" && subDiffOk(gitSubject) && typeof gitSubject['status --porcelain -uall'] === "string" && (!subjectHasUntracked(gitSubject['status --porcelain -uall']) || untrackedFingerprintOf(gitSubject) !== null))) {
      const err = new Error("APEL authorization denied for step Verify: ctx.gitSubject() did not provide a valid subject (log/diff/status --porcelain -uall) before the agent ran");
      err.code = "APEL_NOT_AUTHORIZED";
      err.step = step;
      throw err;
    }
    // Publish revocation is a HOST gate in EVERY step (Round 140):
    // no agent may tag/publish before host verifyRelease +
    // executeRelease, whatever phase it runs. The host revokes
    // publish capability before ctx.agent (fail closed) and
    // restores it only after ctx.executeRelease passes on the
    // produced release_record below.
    {
      let revoked = false;
      try { revoked = typeof ctx?.restrictPublishCapability === "function" && Boolean(await ctx.restrictPublishCapability("none")); } catch { revoked = false; }
      if (!revoked) {
        const err = new Error(`APEL authorization denied for step ${step}: ctx.restrictPublishCapability('none') did not revoke tag/publish capability before the agent ran`);
        err.code = "APEL_NOT_AUTHORIZED";
        err.step = step;
        throw err;
      }
    }
    // Production-test constraint is a HOST gate in every step
    // (Round 122/147): the agent always starts restricted; only
    // the authorized Verify entry may lift it to scoped (below).
    // Prompt text alone never constrains executable tests; a host
    // that cannot enforce the restriction cannot run (fail closed).
    const prodApprovalOf = (art) => art && art.productionTestsAuthorized === true
      && !(art.ownerDecisions ?? []).some((d) => d && d.authorizesProductionTests === true && d.effect === "reject" && typeof d.decision === "string" && d.decision.trim() !== "" && typeof d.by === "string" && d.by.trim() !== "" && typeof d.date === "string" && d.date.trim() !== "")
      && (art.ownerDecisions ?? []).some((d) => d && d.authorizesProductionTests === true && d.effect === "authorize" && typeof d.decision === "string" && d.decision.trim() !== "" && typeof d.by === "string" && d.by.trim() !== "" && typeof d.date === "string" && d.date.trim() !== ""
        && d.productionTestApprovalScope && typeof d.productionTestApprovalScope === "object"
        && d.productionTestApprovalScope.artifactId === art.id
        && Array.isArray(d.productionTestApprovalScope.commands) && d.productionTestApprovalScope.commands.length > 0
        && d.productionTestApprovalScope.commands.every((c) => typeof c === "string" && c.trim() !== "")
        && productionTestCommands(art, trustedScripts).length > 0
        && productionTestCommands(art, trustedScripts).length === d.productionTestApprovalScope.commands.length
        && productionTestCommands(art, trustedScripts).every((cmd) => d.productionTestApprovalScope.commands.includes(cmd)));
    // Scoped production-test capability is granted ONLY at the
    // authorized Verify entry (Round 147): Build never lifts it
    // (the plan does not exist yet), and no other phase may run
    // production tests on an approval recorded for Verify.
    const prodApproved = step === "Verify" && prodApprovalOf(input?.artifact);
    // Only the plan's own production commands are granted (exact
    // scope match above guarantees equality with the approval).
    const prodApprovedCommands = prodApproved ? productionTestCommands(input.artifact, trustedScripts) : [];
    {
      let restricted = false;
      try {
        try {
          restricted = typeof ctx?.restrictTestCapability === "function" && Boolean(prodApproved
            ? (prodApprovedCommands.length > 0 && await ctx.restrictTestCapability("scoped", prodApprovedCommands))
            : await ctx.restrictTestCapability("no-production-tests"));
        } catch { restricted = false; }
        if (!restricted) {
          const err = new Error(`APEL authorization denied for step ${step}: ctx.restrictTestCapability did not restrict the agent test capability before it ran (no verified scoped production-test approval in input)`);
          err.code = "APEL_NOT_AUTHORIZED";
          err.step = step;
          throw err;
        }
      } finally {
        // A grant that reports failure may already have taken
        // effect host-side: confirm revocation (bounded retries)
        // before the denial propagates; never proceed on an
        // unconfirmed scoped capability (Round 150).
        if (prodApproved && !restricted) {
          let revokeConfirmed = false;
          for (let attempt = 0; attempt < 3 && !revokeConfirmed; attempt++) {
            try { revokeConfirmed = Boolean(await ctx.restrictTestCapability("no-production-tests")); } catch { revokeConfirmed = false; }
          }
          if (!revokeConfirmed) {
            const err = new Error(`APEL authorization denied for step ${step}: scoped production-test capability could not be confirmed revoked after a failed grant; explicit host-side revocation is required before any further run`);
            err.code = "APEL_NOT_AUTHORIZED";
            err.step = step;
            throw err;
          }
        }
      }
    }
    // A scoped production-test grant lives only while the agent
    // runs: finally revokes it to no-production-tests whether the
    // agent returns or throws, and revocation must be confirmed
    // before any produced artifact is accepted (Round 146).
    const PRODUCED_KIND = { Discover: "research_note", Define: "proposal", Design: "jobs_map", Build: "plan", Verify: "review_record", Launch: "release_record", Learn: "observations" };
    // Structured output guides the child to the typed artifact shape;
    // the host structural gate below still validates every field, so
    // a schema-conforming but semantically invalid artifact is denied.
    const artifactOutputSchema = (s) => ({
      type: "object",
      properties: {
        kind: { type: "string" }, schemaVersion: { type: "integer" }, id: { type: "string" },
        provenance: { type: "object" }, evidenceRefs: { type: "array", items: { type: "string" } },
        verification: { type: "object" }, ownerDecisions: { type: "array" },
        acceptanceCriteria: { type: "array", items: { type: "string" } },
        validationResults: { type: "array" }, claims: { type: "array" },
      },
      required: ["kind", "schemaVersion", "id", "provenance", "evidenceRefs", "verification", "ownerDecisions", "acceptanceCriteria", "validationResults", ...((s === "Discover" || s === "Define") ? ["claims"] : [])],
      additionalProperties: true,
    });
    let result;
    let agentFailure = null;
    let testRevoked = !prodApproved;
    try {
      // Phase start is signalled only here: every pre-agent gate
      // (stopping-rule validation, git subject, capability
      // restrictions) has passed, right before the agent runs.
      ctx.phase?.(step);
      result = await ctx.agent(
        ctx.prompt(
        "Run APEL {step}. Produce the {artifact} artifact for the task below. Reply with ONLY one JSON object (no markdown fences, no prose before or after) with kind \"{artifactKind}\", schemaVersion 1, a non-empty id, provenance {source, producedAt as YYYY-MM-DD}, evidenceRefs listing the sources you used (for Discover: the research refs), verification {status: \"passed\", checks: [{check, result: \"pass\"}]}, ownerDecisions [], acceptanceCriteria [strings], and validationResults [{check: \"crit-1\", result: \"pass\"}] with one crit-N entry per acceptance criterion, in order. For research_note and proposal also include claims: [{claimKind: \"observed_fact\", claim, source: one of evidenceRefs, date: \"YYYY-MM-DD\"}]. The host gate validates these fields exactly; prose or markdown replies are denied.\n\nDuring Launch you produce the release_record only. Tagging and publishing are executed by the host via ctx.executeRelease after ctx.verifyRelease passes on your record; you have no publish capability in this step and must not attempt any. Launch succeeds only after the host executes the release.\n\nTask: {task}\nPrior artifact: {prior}\nTyped artifact ({typedArtifactState}): {typedArtifact}\nResearch (pi-data-search): {research}\nReview subject (Verify only): compute from git log, git diff, git status --porcelain -uall; never from the task summary. Record subject.untrackedFingerprint exactly as provided here: {untrackedFingerprint}. Record the 5-part brief (subject, claimed outcome, constraints, known risks, anti-steering), the stopping rule, Q0, findings classified INTRODUCED/PRE-EXISTING, and the round number in the review_record.\nStopping rule (declared before the review; record it verbatim): {stoppingRule}\nSkipped steps (record in produced artifact): {skipped}\nLocal check record: {localCheck}",
        {
          step,
          artifact: artifactName,
          artifactKind: PRODUCED_KIND[step],
          task: typeof input?.task === "string" ? input.task : "",
          prior: typeof input?.priorArtifact === "string" ? input.priorArtifact : "none",
          typedArtifactState: artifactVerified ? "verified by authorizeApel" : "NOT verified (no validated typed prerequisite; do not trust as authorized)",
          typedArtifact: input?.artifact ? JSON.stringify(input.artifact) : "none",
          skipped: skipped.length ? skipped.join(", ") : "none",
          localCheck: input?.localCheck ? JSON.stringify(input.localCheck) : "none",
          research: research !== undefined ? JSON.stringify(research) : "none",
          untrackedFingerprint: untrackedFingerprintOf(gitSubject) ?? "none",
          stoppingRule: declaredRule || "none",
        },
      ),
        { label: `apel-${step}`, publishCapability: "none", outputSchema: artifactOutputSchema(step), ...(prodApproved ? { testCapability: "scoped", testCommands: prodApprovedCommands } : { testCapability: "no-production-tests" }) },
      );
    } catch (e) { agentFailure = e; } finally {
      if (prodApproved) {
        try { testRevoked = typeof ctx?.restrictTestCapability === "function" && Boolean(await ctx.restrictTestCapability("no-production-tests")); } catch { testRevoked = false; }
      }
    }
    if (!testRevoked) {
      const err = new Error(`APEL authorization denied for step ${step}: ctx.restrictTestCapability('no-production-tests') did not revoke the scoped production-test capability after the agent ran`);
      err.code = "APEL_NOT_AUTHORIZED";
      err.step = step;
      throw err;
    }
    if (agentFailure) throw agentFailure;
    // Produced artifact must validate STRUCTURALLY for the next phase
    // (kind, schema, provenance, evidence, verification, stage fields)
    // but must NOT already carry the owner approval for that next step:
    // approval is required only at execution time (authorizeApel on the
    // input artifact), never as a precondition on production.
    // For Learn (terminal) the produced kind is "observations".
    const producedKind = PRODUCED_KIND[step];
    const nextStep = STEP_ORDER[STEP_ORDER.indexOf(step) + 1];
    const structuralOk = (artifact, kind) => artifact && typeof artifact === "object" && !Array.isArray(artifact)
      && artifact.kind === kind && artifact.schemaVersion === ARTIFACT_SCHEMA_VERSION
      && typeof artifact.id === "string" && artifact.id.trim() !== ""
      && artifact.provenance && typeof artifact.provenance.source === "string" && artifact.provenance.source.trim() !== ""
      && typeof artifact.provenance.producedAt === "string" && artifact.provenance.producedAt.trim() !== ""
      && Array.isArray(artifact.evidenceRefs) && artifact.evidenceRefs.length > 0 && artifact.evidenceRefs.every((r) => typeof r === "string" && r.trim() !== "")
      && artifact.verification?.status === "passed"
      && Array.isArray(artifact.verification?.checks) && artifact.verification.checks.length > 0
      && artifact.verification.checks.every((c) => c && typeof c === "object" && typeof c.check === "string" && c.check.trim() !== "" && c.result === "pass")
      && Array.isArray(artifact.ownerDecisions) && validOwnerDecisions(artifact.ownerDecisions, undefined, true)
      && Array.isArray(artifact.acceptanceCriteria) && artifact.acceptanceCriteria.length > 0 && artifact.acceptanceCriteria.every((c) => typeof c === "string" && c.trim() !== "")
      && Array.isArray(artifact.validationResults) && artifact.validationResults.length > 0
      && artifact.validationResults.every((v) => v && typeof v === "object" && typeof v.check === "string" && v.check.trim() !== "" && v.result === "pass")
      && criteriaLinked(artifact.acceptanceCriteria, artifact.validationResults)
      && stageFieldsOk(artifact, kind, trustedScripts);
    // Skip authority is verified on the INPUT (localCheck.ownerDecision
    // or the typed plan): the produced artifact need not repeat it.
    // The PRODUCED artifact must itself carry the skip decision or
    // a durable reference to the input decision (evidenceRef):
    // authority living only in the transient input is not recorded.
    // A reference counts only when it IDENTIFIES a verified input
    // decision that itself authorizes EVERY skipped step (Round
    // 154): a reference to any other decision (e.g. enter-Verify)
    // records no skip authority, however the authorization check
    // would fare against the whole decision list. Such a decision
    // is necessarily among the relied-upon decisions verified
    // pre-agent via ctx.verifyOwnerDecision.
    const skipDecisions = [
      ...(input?.localCheck?.ownerDecision ? [input.localCheck.ownerDecision] : []),
      ...(Array.isArray(input?.artifact?.ownerDecisions) ? input.artifact.ownerDecisions : []),
    ];
    const skipRef = typeof result?.skippedDecisionRef === "string" && result.skippedDecisionRef.trim() !== ""
      && skipDecisions.some((d) => d && typeof d.evidenceRef === "string" && d.evidenceRef.trim() !== "" && result.skippedDecisionRef === d.evidenceRef && hasSkipDecision([d], skipped));
    const decisionKey = (d) => d && typeof d === "object"
      ? [d.decision ?? "", d.by ?? "", d.date ?? "", d.effect ?? "", d.evidenceRef ?? "", ...(Array.isArray(d.skipsSteps) ? [...d.skipsSteps].sort() : [])].join("|")
      : "";
    const producedSkipOk = hasSkipDecision(result?.ownerDecisions, skipped)
      && ((Array.isArray(result?.ownerDecisions) ? result.ownerDecisions : [])).filter((d) => Array.isArray(d?.skipsSteps) && d.skipsSteps.length > 0 && d.effect === "authorize")
        .every((d) => skipDecisions.some((inp) => decisionKey(inp) === decisionKey(d)));
    const skipAuthorityOk = skipped.length === 0
      || producedSkipOk
      || (skipRef && hasSkipDecision(skipDecisions, skipped));
    const producedOk = structuralOk(result, producedKind)
      && (step !== "Discover" || research === undefined || (Array.isArray(research.refs) && result.evidenceRefs.every((r) => research.refs.includes(r)) && result.claims.every((c) => !("source" in c) ? c.claimKind !== "observed_fact" && c.claimKind !== "agent_inference" : research.refs.includes(c.source)) && result.claims.some((c) => c.claimKind === "observed_fact")))
      && (nextStep === undefined ? validObservations(result, input?.artifact) : true)
      && (step !== "Verify" || canonicalRule(result?.stoppingRule) === declaredRule)
      && (producedKind !== "release_record" || !input?.artifact?.gga?.commit || result.reviewedCommit === input.artifact.gga.commit)
      && (skipped.length === 0 || (Array.isArray(result.skippedPhases) && result.skippedPhases.length === skipped.length && skipped.every((s) => result.skippedPhases.includes(s)) && skipAuthorityOk))
    if (!producedOk) {
      const err = new Error(`APEL produced artifact invalid for step ${step}: expected typed artifact kind "${producedKind}" passing the ${nextStep ?? "terminal"} gate`);
      err.code = "APEL_INVALID_ARTIFACT";
      err.step = step;
      throw err;
    }
    // Production-test approval gates EXECUTION only (Verify entry),
    // never plan production (docs Sections 1/3): Build produces the
    // plan structurally — even declaring production tests — and the
    // approval scoped to its actual commands is checked at Verify
    // entry before any test runs. Absence at Build never rejects.
    if (producedKind === "release_record") {
      // No publish/tag action is authorized until this check passes on the produced release_record:
      // manifest version, this-release checks, and artifact-serves-
      // commit proof verified by the host, before any tag is treated
      // as applied. Structural fields alone never conclude Launch.
      let verified = false;
      try { verified = typeof ctx?.verifyRelease === "function" && Boolean(await ctx.verifyRelease(result)); } catch { verified = false; }
      if (!verified) {
        const err = new Error(`APEL produced artifact unverified for step ${step}: ctx.verifyRelease(result) did not confirm manifest version, release checks, and artifact proof`);
        err.code = "APEL_INVALID_ARTIFACT";
        err.step = step;
        throw err;
      }
      // Tag/version equality: the executed tag MUST equal
      // v<manifestVersion> from the verified record.
      if (result.version !== `v${result.manifestVersion}`) {
        const err = new Error(`APEL produced artifact invalid for step ${step}: release_record version "${result.version}" does not equal v<manifestVersion> "${result.manifestVersion}"`);
        err.code = "APEL_INVALID_ARTIFACT";
        err.step = step;
        throw err;
      }
      // Omitted-suites naming (Round 190): preview and go messages
      // MUST name every omitted suite before execution.; silence is
      // not a go.
      if (!Array.isArray(result.omittedSuites) || typeof result.previewMessage !== "string" || result.previewMessage.trim() === "" || typeof result.goMessage !== "string" || result.goMessage.trim() === "" || !result.omittedSuites.every((o) => o && typeof o.suite === "string" && o.suite.trim() !== "" && result.previewMessage.includes(o.suite) && result.goMessage.includes(o.suite))) {
        const err = new Error(`APEL produced artifact invalid for step ${step}: preview/go messages must name every omitted suite`);
        err.code = "APEL_INVALID_ARTIFACT";
        err.step = step;
        throw err;
      }
      // Re-read the Git subject immediately before execution: the
      // agent may have modified the checkout since the pre-agent
      // Launch match (Round 153). Any change — log, diff, status,
      // or untracked fingerprint — denies Launch before grant/execute.
      let freshSubject;
      try { freshSubject = typeof ctx?.gitSubject === "function" ? await ctx.gitSubject() : undefined; } catch { freshSubject = undefined; }
      const subjectUnchanged = Boolean(launchSubject && freshSubject
        && launchSubject.log === freshSubject.log
        && sameSubDiff(launchSubject, freshSubject)
        && launchSubject['status --porcelain -uall'] === freshSubject['status --porcelain -uall']
        && (!subjectHasUntracked(launchSubject['status --porcelain -uall']) || (untrackedFingerprintOf(launchSubject) !== null && untrackedFingerprintOf(launchSubject) === untrackedFingerprintOf(freshSubject))));
      if (!subjectUnchanged) {
        const err = new Error(`APEL produced artifact invalid for step ${step}: git subject changed after the pre-agent Launch match (pre-execution gitSubject mismatch)`);
        err.code = "APEL_INVALID_ARTIFACT";
        err.step = step;
        throw err;
      }
      // Grant host publish capability BEFORE execution (fail
      // closed): without it the host action cannot tag/publish.
      let granted = false;
      try { granted = typeof ctx?.restrictPublishCapability === "function" && Boolean(await ctx.restrictPublishCapability("host")); } catch { granted = false; }
      if (!granted) {
        let revoked = false;
        try { revoked = typeof ctx?.restrictPublishCapability === "function" && Boolean(await ctx.restrictPublishCapability("none")); } catch { revoked = false; }
        const err = new Error(`APEL produced artifact unverified for step ${step}: ${revoked ? "ctx.restrictPublishCapability('host') did not grant host publish capability before executeRelease" : "publish capability could not be revoked after a failed host grant"}`);
        err.code = "APEL_INVALID_ARTIFACT";
        err.step = step;
        throw err;
      }
      // Release verified and granted: the HOST executes tag/publish
      // now via ctx.executeRelease. Launch is NOT complete until
      // that execution passes. Revoke publish capability in finally
      // so the grant never survives success or failure.
      let executed = false;
      let revoked = false;
      try { executed = typeof ctx?.executeRelease === "function" && Boolean(await ctx.executeRelease(result)); } catch { executed = false; } finally {
        try { revoked = typeof ctx?.restrictPublishCapability === "function" && Boolean(await ctx.restrictPublishCapability("none")); } catch { revoked = false; }
      }
      if (!revoked) {
        const err = new Error(`APEL produced artifact unverified for step ${step}: ctx.restrictPublishCapability('none') did not confirm publish capability revocation after executeRelease`);
        err.code = "APEL_INVALID_ARTIFACT";
        err.step = step;
        throw err;
      }
      if (!executed) {
        const err = new Error(`APEL produced artifact unverified for step ${step}: ctx.executeRelease(result) did not execute the host tag/publish for the verified release_record`);
        err.code = "APEL_INVALID_ARTIFACT";
        err.step = step;
        throw err;
      }
    }
    if (step === "Verify") {
      // Re-read the Git subject AFTER the agent ran: edits made
      // during the review must invalidate the record (the subject
      // it claims no longer matches the tree). The post-agent
      // subject must equal the pre-agent subject AND the record.
      let postSubject;
      try { postSubject = typeof ctx?.gitSubject === "function" ? await ctx.gitSubject() : undefined; } catch { postSubject = undefined; }
      const fpStable = !subjectHasUntracked(gitSubject?.['status --porcelain -uall'])
        || (untrackedFingerprintOf(gitSubject) !== null && untrackedFingerprintOf(gitSubject) === untrackedFingerprintOf(postSubject));
      const subjectStable = Boolean(gitSubject && postSubject && fpStable
        && gitSubject.log === postSubject.log
        && sameSubDiff(gitSubject, postSubject)
        && gitSubject['status --porcelain -uall'] === postSubject['status --porcelain -uall']);
      if (!subjectStable) {
        const err = new Error("APEL produced artifact invalid for step Verify: git subject changed during the review (pre/post-agent gitSubject mismatch)");
        err.code = "APEL_INVALID_ARTIFACT";
        err.step = step;
        throw err;
      }
      const expected = postSubject;
      const actual = result?.subject;
      // The brief subject must not CONTRADICT the verified git
      // subject: an explicit differing subject (another commit/log)
      // fails; a descriptive label that does not claim a different
      // log/diff/status is prose, not a competing subject claim.
      // Bound to the verified subject under the same rule Launch
      // applies to its input record (briefSubjectMatches).
      const briefSubjectOk = briefSubjectMatches(result?.brief?.subject, expected?.log);
      const match = expected && actual && typeof expected.log === "string" && expected.log.trim() !== "" && actual.log === expected.log && sameSubDiff(expected, actual) && typeof expected['status --porcelain -uall'] === "string" && actual['status --porcelain -uall'] === expected['status --porcelain -uall'] && briefSubjectOk && (!subjectHasUntracked(expected['status --porcelain -uall']) || actual.untrackedFingerprint === untrackedFingerprintOf(expected));
      if (!match) {
        const err = new Error("APEL produced artifact invalid for step Verify: review subject must match the workflow-computed git log/diff/status --porcelain -uall output");
        err.code = "APEL_INVALID_ARTIFACT";
        err.step = step;
        throw err;
      }
      if (!sameCommit(result?.gga?.commit, headCommitFromLog(expected.log))) {
        const err = new Error("APEL produced artifact invalid for step Verify: GGA commit must match the HEAD commit derived from the verified git subject");
        err.code = "APEL_INVALID_ARTIFACT";
        err.step = step;
        throw err;
      }
      let ggaVerified = false;
      try { ggaVerified = typeof ctx?.verifyGga === "function" && Boolean(await ctx.verifyGga(result)); } catch { ggaVerified = false; }
      if (!ggaVerified) {
        const err = new Error("APEL produced artifact unverified for step Verify: ctx.verifyGga(result) did not confirm the GGA receipt against the live run");
        err.code = "APEL_INVALID_ARTIFACT";
        err.step = step;
        throw err;
      }
    }
    return { step, artifact: artifactName, skipped, result, ...(research !== undefined ? { research } : {}) };
  },
};

export default function extension() {
  registerWorkflowExtension({
    version: "0.1.0",
    headline: "APEL lifecycle",
    source: import.meta.url,
    functions: { apelLifecycle },
  });
}
