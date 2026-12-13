#!/usr/bin/env node
// APEL Primitive 3 mechanical boundary check: validates a verdict-loop
// ledger artifact (round snapshots + per-round ASK confirmations +
// judge declaration + evidence refs) and recomputes the verdict, never
// trusting the claimed one. This is the machine-checkable half of
// skills/apel-verdict-loop:
//   - judge must be read-only and fresh-context; any recorded judge
//     mutation blocks the verdict (builder-only mutation);
//   - every fix round requires its own recorded operator ASK
//     confirmation (allowlist: operator/user/human/owner, strict ISO
//     timestamp, confirmed before that round's appliedAt);
//   - iterations must snapshot every claimed round; hard cap of 3
//     rounds and anti-thrash stop after any 2 consecutive
//     non-improving iterations fail mechanically;
//   - capture/grader evidence bundles (per credited round; entries
//     carry `round`, missing round = final round) must exist as files
//     beside the ledger, match their recorded sha256, be fresh by
//     file mtime against the real clock, and each grader report must
//     be a structurally valid grade.mjs pass for this ledger's
//     taskId; anything missing, mismatched, malformed, or stale
//     yields NOT VERIFIED.
// Trust boundary (honest scope): operator identity, declared
// timestamps, and round order are ledger attestations. A standalone
// CLI run cannot verify who confirmed; hosted runs must supply these
// through the trusted host channel (the ctx.verify* pattern the
// lifecycle gate uses), never from builder artifacts. This checker
// enforces presence, order, consistency, digests, and file-time
// freshness on the artifact it is given. The ledger is
// caller-provided evidence input (like a grader spec); persistence
// stays in .ai/Engram per the skill. No state is stored here.
// Usage: node scripts/apel/verdict-check.mjs --ledger <ledger.json>
//          [--max-age-hours <n>] [--out <report.json>]
// Exit codes: 0 verdict pass, 1 verdict fail or NOT VERIFIED or blocked,
// 2 usage or malformed ledger. The report is written in all verdict
// cases and is byte-deterministic (fixed key order, no timestamps).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { fail } from "./internal/text-png.mjs";

const USAGE = "usage: node scripts/apel/verdict-check.mjs --ledger <ledger.json> [--max-age-hours <n>] [--out <report.json>]";
const ROUND_CAP = 3;
const HASH_RE = /^sha256:[0-9a-f]{64}$/;
const OPERATORS = new Set(["operator", "user", "human", "owner"]);
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const isIso = (v) => {
  if (typeof v !== "string") return false;
  const m = ISO_RE.exec(v);
  if (!m || Number.isNaN(new Date(v).getTime())) return false;
  const [y, mo, d, h, mi, sec] = m.slice(1, 7).map(Number);
  if (h > 23 || mi > 59 || sec > 59) return false;
  const cal = new Date(Date.UTC(y, mo - 1, d));
  return cal.getUTCFullYear() === y && cal.getUTCMonth() === mo - 1 && cal.getUTCDate() === d;
};

function parseArgs(argv) {
  const args = { ledger: null, out: null, maxAgeHours: 24 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) fail("UsageError", `${a} requires a value. ${USAGE}`);
      return argv[++i];
    };
    if (a === "--ledger") args.ledger = next();
    else if (a === "--out") args.out = next();
    else if (a === "--max-age-hours") {
      const v = Number(next());
      if (!Number.isFinite(v) || v <= 0 || !Number.isFinite(v * 3600_000)) fail("UsageError", `--max-age-hours must be a positive number with a finite millisecond conversion. ${USAGE}`);
      args.maxAgeHours = v;
    } else fail("UsageError", `unknown argument "${a}". ${USAGE}`);
  }
  if (!args.ledger) fail("UsageError", `--ledger is required. ${USAGE}`);
  return args;
}

function readJson(path, what) {
  let raw;
  try { raw = readFileSync(path, "utf8"); } catch (e) { fail("LedgerError", `cannot read ${what} file "${path}": ${e.message}`); }
  try { return JSON.parse(raw); } catch (e) { fail("LedgerError", `${what} file "${path}" is not valid JSON: ${e.message}`); }
}

function requireObject(v, field) {
  if (!v || typeof v !== "object" || Array.isArray(v)) fail("LedgerError", `ledger requires object field "${field}"`);
  return v;
}

function evaluate(ledger, maxAgeHours, ledgerDir) {
  requireObject(ledger, "(root)");
  const judge = requireObject(ledger.judge, "judge");
  if (!Number.isInteger(ledger.rounds) || ledger.rounds < 0) fail("LedgerError", "ledger requires integer rounds >= 0");
  if (!Array.isArray(ledger.iterations)) fail("LedgerError", "ledger requires iterations array (one snapshot per round)");
  if (ledger.iterations.length !== ledger.rounds) fail("LedgerError", `ledger iterations length ${ledger.iterations.length} must equal rounds ${ledger.rounds} (one snapshot per claimed round)`);
  ledger.iterations.forEach((snap, i) => {
    if (!snap || typeof snap !== "object" || Array.isArray(snap)) fail("LedgerError", `ledger iterations[${i}] must be a snapshot object`);
    if (snap.round !== i + 1) fail("LedgerError", `ledger iterations[${i}].round must be ${i + 1}`);
    if (typeof snap.improved !== "boolean") fail("LedgerError", `ledger iterations[${i}].improved must be a boolean`);
    if (!isIso(snap.appliedAt)) fail("LedgerError", `ledger iterations[${i}].appliedAt must be a valid ISO timestamp string`);
    if (i > 0 && new Date(snap.appliedAt).getTime() <= new Date(ledger.iterations[i - 1].appliedAt).getTime()) fail("LedgerError", "ledger iterations appliedAt must be strictly increasing by round");
    if (!Array.isArray(snap.blocking) || snap.blocking.some((b) => typeof b !== "string" || b.trim() === "")) {
      fail("LedgerError", `ledger iterations[${i}].blocking must be an array of non-empty strings`);
    }
    if (!Array.isArray(snap.appliedFixes) || snap.appliedFixes.some((b) => typeof b !== "string" || b.trim() === "")) {
      fail("LedgerError", `ledger iterations[${i}].appliedFixes must be an array of non-empty strings`);
    }
  });
  if (typeof ledger.taskId !== "string" || ledger.taskId.trim() === "") fail("LedgerError", "ledger requires non-empty string taskId");
  if (ledger.rounds >= 1 && (!Array.isArray(ledger.initialBlocking) || ledger.initialBlocking.some((b) => typeof b !== "string" || b.trim() === ""))) {
    fail("LedgerError", "ledger requires initialBlocking array when rounds >= 1 (baseline for computed improvement)");
  }
  if (!Array.isArray(ledger.evidence)) fail("LedgerError", "ledger requires evidence array");
  if (!Array.isArray(ledger.blocking) || ledger.blocking.some((b) => typeof b !== "string" || b.trim() === "")) {
    fail("LedgerError", "ledger blocking must be an array of non-empty strings (explicit, possibly empty)");
  }
  const blocking = ledger.blocking;
  const reasons = [];
  const stops = [];
  let evidenceBad = false;
  const now = new Date();

  // Judge boundary: read-only, fresh-context, zero recorded mutations.
  if (judge.readOnly !== true) reasons.push("JUDGE_NOT_READONLY");
  if (judge.freshContext !== true) reasons.push("JUDGE_NOT_FRESH");
  if (judge.mutations !== undefined && (!Array.isArray(judge.mutations) || judge.mutations.length > 0)) reasons.push("JUDGE_MUTATION");
  if (judge.role !== undefined && judge.role !== "judge") reasons.push("JUDGE_ROLE");

  // ASK gate per round: every fix round needs its own confirmation by
  // an allowlisted operator identity with a valid, non-future time.
  if (ledger.rounds >= 1) {
    const confirmations = Array.isArray(ledger.askGate?.confirmations) ? ledger.askGate.confirmations : [];
    const covered = (r) => confirmations.some((c) => {
      if (!c || typeof c !== "object" || c.round !== r) return false;
      if (typeof c.confirmedBy !== "string" || !OPERATORS.has(c.confirmedBy.trim().toLowerCase())) return false;
      if (!isIso(c.confirmedAt)) return false;
      const at = new Date(c.confirmedAt);
      if (Number.isNaN(at.getTime()) || at.getTime() > now.getTime()) return false;
      if (at.getTime() >= new Date(ledger.iterations[r - 1].appliedAt).getTime()) return false;
      if (!(r < 2 || at.getTime() > new Date(ledger.iterations[r - 2].appliedAt).getTime())) return false;
      // The confirmation binds the exact fix set applied in this round.
      if (!Array.isArray(c.fixSet) || c.fixSet.some((b) => typeof b !== "string" || b.trim() === "")) return false;
      const applied = [...ledger.iterations[r - 1].appliedFixes].sort();
      return JSON.stringify([...c.fixSet].sort()) === JSON.stringify(applied);
    });
    for (let r = 1; r <= ledger.rounds; r++) {
      if (!covered(r)) { reasons.push("ASK_GATE"); break; }
    }
  }

  // Mechanical stops: round cap and anti-thrash anywhere in sequence.
  if (ledger.rounds > ROUND_CAP) { reasons.push("CAP_EXCEEDED"); stops.push("CAP"); }
  const it = ledger.iterations;
  // Improvement is computed from snapshot blocking counts, never
  // trusted from the declared flag: round 1 improves iff its blocking
  // shrinks vs initialBlocking; later rounds vs the previous snapshot.
  const computedImproved = it.map((snap, i) => {
    const prevCount = i === 0 ? ledger.initialBlocking.length : it[i - 1].blocking.length;
    return snap.blocking.length < prevCount;
  });
  if (it.some((snap, i) => snap.improved !== computedImproved[i])) reasons.push("IMPROVED_MISMATCH");
  if (computedImproved.some((v, i) => i > 0 && v === false && computedImproved[i - 1] === false)) {
    reasons.push("ANTI_THRASH"); stops.push("ANTI_THRASH");
  }

  // Evidence: capture + grader files beside the ledger, digest-verified
  // against the recorded sha256 (refs contained under the ledger
  // directory), and fresh against the real clock.
  // Anything missing, mismatched, or stale is NOT VERIFIED, never pass.
  const maxAgeMs = maxAgeHours * 3600_000;
  // Evidence bundles are per credited round: an entry's `round` binds
  // it to that iteration (missing round = the final round, for
  // single-bundle ledgers). Every declared bundle plus the final
  // round bundle must verify; predates-fix compares against that
  // round's appliedAt. Reason suffixes carry "@r<n>" for non-final
  // bundles so failures stay attributable.
  const entryRound = (e) => (e.round === undefined ? ledger.rounds : e.round);
  for (const e of ledger.evidence) {
    if (!e || typeof e !== "object") continue;
    if (e.round !== undefined && (!Number.isInteger(e.round) || e.round < 0 || e.round > ledger.rounds || (ledger.rounds >= 1 && e.round === 0))) {
      fail("LedgerError", "ledger evidence round must be an integer within [1, rounds] (0 only when rounds is 0)");
    }
  }
  const bundleRounds = new Set();
  if (ledger.rounds >= 1) { for (let r = 1; r <= ledger.rounds; r++) bundleRounds.add(r); } else bundleRounds.add(0);
  let unknownEvidence = false;
  for (const e of ledger.evidence) {
    if (!e || typeof e !== "object" || Array.isArray(e) || (e.kind !== "capture" && e.kind !== "artifact" && e.kind !== "spec" && e.kind !== "grader")) { unknownEvidence = true; continue; }
    bundleRounds.add(entryRound(e));
  }
  if (unknownEvidence) { reasons.push("EVIDENCE_UNKNOWN"); evidenceBad = true; }
  const GRADER_KINDS = new Set(["contrast", "token_equals", "present", "absent", "within_bounds", "min_size", "no_overlap"]);
  const artifactDigestByBundle = {};
  const resolvedByBundle = {};
  const GRADE_PATH = fileURLToPath(new URL("./grade.mjs", import.meta.url));
  const SAMPLE_PATH = fileURLToPath(new URL("./sample.mjs", import.meta.url));
  for (const bundleRound of [...bundleRounds].sort((a, b) => a - b)) {
    const suffix = bundleRound === ledger.rounds ? "" : `@r${bundleRound}`;
    const bundleAppliedAt = bundleRound >= 1 ? new Date(it[bundleRound - 1].appliedAt).getTime() : null;
    // Non-final rounds evidence only its own fix window: it must
    // postdate its round's appliedAt and precede the next round's.
    const bundleNextAppliedAt = bundleRound >= 1 && bundleRound < ledger.rounds
      ? new Date(it[bundleRound].appliedAt).getTime()
      : null;
    for (const kind of ["capture", "artifact", "spec", "grader"]) {
      const rk = kind === "grader" && suffix ? `GRADER_NOT_PASS${suffix}` : `${kind}${suffix}`;
      const all = ledger.evidence.filter((e) => e && typeof e === "object" && e.kind === kind && entryRound(e) === bundleRound);
      if (all.length > 1) { reasons.push(`EVIDENCE_DUPLICATE:${rk}`); evidenceBad = true; continue; }
      const ev = all[0];
      if (!ev) { reasons.push(kind === "grader" && suffix ? `GRADER_NOT_PASS${suffix}` : `EVIDENCE_MISSING:${rk}`); evidenceBad = true; continue; }
      if (typeof ev.ref !== "string" || ev.ref.trim() === "") { reasons.push(`EVIDENCE_MISSING:${rk}`); evidenceBad = true; }
      if (kind === "capture") {
        const vp = ev.viewport;
        const vpOk = vp && typeof vp === "object" && !Array.isArray(vp)
          && Number.isFinite(vp.width) && vp.width > 0
          && Number.isFinite(vp.height) && vp.height > 0
          && Number.isFinite(vp.deviceScaleFactor) && vp.deviceScaleFactor > 0;
        if (!vpOk) { reasons.push(`EVIDENCE_UNVIEWPORTED:capture${suffix}`); evidenceBad = true; }
      }
      let mtime = undefined;
      let fileDigest = null;
      let resolvedPath = null;
      if (typeof ev.hash !== "string" || !HASH_RE.test(ev.hash)) { reasons.push(`EVIDENCE_UNHASHED:${rk}`); evidenceBad = true; }
      else if (typeof ev.ref === "string" && ev.ref.trim() !== "") {
        const target = resolve(ledgerDir, ev.ref);
        const rel = relative(ledgerDir, target);
        if (isAbsolute(ev.ref) || rel.startsWith(".." + sep) || rel === ".." || isAbsolute(rel)) {
          reasons.push(`EVIDENCE_REF_ESCAPE:${rk}`); evidenceBad = true;
        } else {
          let digest = null;
          let bytes = null;
          try {
            const real = realpathSync(target);
            const relReal = relative(realpathSync(ledgerDir), real);
            if (relReal.startsWith(".." + sep) || relReal === ".." || isAbsolute(relReal)) throw new Error("escape");
            bytes = readFileSync(real);
            resolvedPath = real;
            mtime = statSync(real).mtimeMs;
            digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");
          } catch { digest = null; }
          if (digest !== ev.hash) { reasons.push(`EVIDENCE_HASH_MISMATCH:${rk}`); evidenceBad = true; }
          else {
            fileDigest = digest;
            if (kind === "artifact") artifactDigestByBundle[bundleRound] = digest;
            if ((kind === "capture" || kind === "artifact" || kind === "spec") && resolvedPath) (resolvedByBundle[bundleRound] ??= {})[kind] = resolvedPath;
            if (kind === "grader") {
            // A passing ledger verdict requires a passing grader
            // report for this ledger's task, in the exact grade.mjs
            // output structure (unique check ids, known kinds,
            // measured/threshold fields, verdict consistent with
            // per-check pass flags). Structural provenance only:
            // hosted runs attest production via the trusted channel.
            let gReport = null;
            try { gReport = JSON.parse(bytes.toString("utf8")); } catch { gReport = null; }
            const ids = new Set();
            const numOk = (v) => v === null || (typeof v === "number" && Number.isFinite(v));
            const checkShapeOk = (c) => {
              if (!c || typeof c !== "object" || typeof c.id !== "string" || c.id.trim() === "" || ids.has(c.id)) return false;
              ids.add(c.id);
              if (!GRADER_KINDS.has(c.kind) || typeof c.pass !== "boolean" || !("measured" in c) || !("threshold" in c)) return false;
              // present/absent checks read spec-relative files outside
              // the verified bundle; visual-evidence verdicts never
              // credit them (their inputs are not hash/mtime bound).
              if (c.kind === "present" || c.kind === "absent") return false;
              if (!(numOk(c.measured) || typeof c.measured === "string" || typeof c.measured === "boolean")) return false;
              // grade.mjs threshold emission per kind, for every check.
              const t = c.threshold;
              if (c.kind === "within_bounds" || c.kind === "min_size" || c.kind === "no_overlap" || c.kind === "absent") { if (t !== 0) return false; }
              else if (c.kind === "present") { if (t !== 1) return false; }
              else if (c.kind === "contrast") { if (typeof t !== "number" || !Number.isFinite(t)) return false; }
              else if (c.kind === "token_equals") { if (!(typeof t === "string" || (typeof t === "number" && Number.isFinite(t)))) return false; }
              // A pass flag must be implied by the measured/threshold
              // values grade.mjs would have emitted; null measured can
              // never pass (invalid rect/color paths fail in grade.mjs).
              if (!c.pass) return true;
              switch (c.kind) {
                case "contrast": return typeof c.measured === "number" && Number.isFinite(c.measured) && c.measured + 0.005 >= t;
                case "token_equals": return c.measured !== null && c.measured === t;
                case "within_bounds": case "no_overlap": case "absent": return c.measured === 0;
                case "min_size": return typeof c.measured === "number" && Number.isFinite(c.measured) && c.measured >= 0;
                case "present": return typeof c.measured === "number" && Number.isFinite(c.measured) && c.measured >= 1;
                default: return false;
              }
            };
            const gChecksOk = gReport && Array.isArray(gReport.checks) && gReport.checks.length > 0
              && gReport.checks.every(checkShapeOk)
              && gReport.verdict === (gReport.checks.every((c) => c.pass) ? "pass" : "fail");
            if (!gReport || gReport.task_id !== ledger.taskId || !gChecksOk || gReport.artifact_sha256 !== artifactDigestByBundle[bundleRound]) {
              reasons.push(`GRADER_NOT_PASS${suffix}`); evidenceBad = true;
            } else if (gReport.verdict !== "pass") {
              reasons.push(`GRADER_NOT_PASS${suffix}`);
            }
            // Attested production: re-run the grader over this
            // bundle's digest-verified spec + artifact and require a
            // byte-identical report. A hand-built report with
            // plausible values cannot pass this binding.
            if (gReport && gReport.task_id === ledger.taskId && gChecksOk && gReport.artifact_sha256 === artifactDigestByBundle[bundleRound]) {
              const paths = resolvedByBundle[bundleRound] ?? {};
              if (!paths.spec || !paths.artifact) {
                reasons.push(`GRADER_NOT_PASS${suffix}`); evidenceBad = true;
              } else {
                const tmpDir = mkdtempSync(join(tmpdir(), "apel-regrade-"));
                try {
                  const outPath = join(tmpDir, "report.json");
                  const r = spawnSync(process.execPath, [GRADE_PATH, "--spec", paths.spec, "--artifact", paths.artifact, "--out", outPath]);
                  let reproduced = null;
                  try { reproduced = readFileSync(outPath); } catch { reproduced = null; }
                  if ((r.status !== 0 && r.status !== 1) || !reproduced || !reproduced.equals(bytes)) {
                    reasons.push(`GRADER_NOT_PASS${suffix}`); evidenceBad = true;
                  }
                } finally {
                  rmSync(tmpDir, { recursive: true, force: true });
                }
              }
            }
            // Capture binding: re-sample this bundle's capture over
            // the artifact's own rects and require the measured
            // screenshot tokens to match the artifact byte-for-byte
            // in value. Swapping the capture (and its ledger hash)
            // cannot keep a pass.
            {
              const paths = resolvedByBundle[bundleRound] ?? {};
              if (paths.capture && paths.artifact) {
                let bound = false;
                try {
                  const art = JSON.parse(readFileSync(paths.artifact, "utf8"));
                  const rectsById = new Map((art.rects ?? []).map((r) => [r.id, r]));
                  const specControls = (art.controls ?? []).map((c) => {
                    const r = rectsById.get(c.id);
                    return r ? { id: c.id, role: typeof c.role === "string" ? c.role : "control", rect: { x: r.x, y: r.y, w: r.w, h: r.h } } : null;
                  });
                  // Graded refs may only credit sampler-verified
                  // fields: token_equals on controls.<id>.<field> with
                  // field in the verified set; contrast refs into
                  // controls must be .hex of a sampled control.
                  // Builder-added artifact fields are never credited.
                  let refsOk = false;
                  if (paths.spec) {
                    try {
                      const spec = JSON.parse(readFileSync(paths.spec, "utf8"));
                      const idSet = new Set((art.controls ?? []).map((c) => c.id));
                      const VERIFIED = new Set(["hex", "rgb", "pixels_sampled"]);
                      refsOk = Array.isArray(spec.checks) && spec.checks.every((chk) => {
                        if (chk.kind === "token_equals") {
                          const m = /^controls\.([^.]+)\.([^.]+)$/.exec(typeof chk.ref === "string" ? chk.ref : "");
                          return !!m && !/^\d+$/.test(m[1]) && idSet.has(m[1]) && VERIFIED.has(m[2]);
                        }
                        if (chk.kind === "contrast") {
                          // Visual verdicts credit only sampled colors:
                          // both sides must reference controls.<id>.hex
                          // of re-sampled controls (no literal colors).
                          const okSide = (ref) => {
                            const m = typeof ref === "string" ? /^controls\.([^.]+)\.hex$/.exec(ref) : null;
                            return !!m && !/^\d+$/.test(m[1]) && idSet.has(m[1]);
                          };
                          return okSide(chk.fg_ref) && okSide(chk.bg_ref);
                        }
                        if (chk.kind === "within_bounds" || chk.kind === "min_size" || chk.kind === "no_overlap") {
                          const okRect = (v) => {
                            const m = typeof v === "string" ? /^rects\.([^.]+)$/.exec(v) : null;
                            return !!m && idSet.has(m[1]);
                          };
                          if (chk.kind === "within_bounds") return okRect(chk.rect_ref) && chk.canvas_ref === "meta.size";
                          if (chk.kind === "min_size") return okRect(chk.rect_ref);
                          return okRect(chk.a_ref) && okRect(chk.b_ref) && chk.a_ref !== chk.b_ref;
                        }
                        return true;
                      });
                    } catch { refsOk = false; }
                  }
                  if (specControls.length > 0 && specControls.every(Boolean)) {
                    const tmpDir = mkdtempSync(join(tmpdir(), "apel-resample-"));
                    try {
                      const specPath = join(tmpDir, "spec.json");
                      writeFileSync(specPath, JSON.stringify({ controls: specControls }));
                      const r = spawnSync(process.execPath, [SAMPLE_PATH, paths.capture, specPath]);
                      if (r.status === 0) {
                        const sampled = JSON.parse(r.stdout.toString("utf8"));
                        const byId = new Map((sampled.controls ?? []).map((c) => [c.id, c]));
                        const sizeOk = !!art.meta?.size && !!sampled.meta?.size && art.meta.size.width === sampled.meta.size.width && art.meta.size.height === sampled.meta.size.height;
                        const uniq = (arr) => new Set(arr).size === arr.length;
                        const artIds = (art.controls ?? []).map((c) => c.id);
                        const rectIds = (art.rects ?? []).map((r) => r.id);
                        const idsOk = uniq(artIds) && uniq(rectIds) && uniq([...byId.keys()])
                          && JSON.stringify([...artIds].sort()) === JSON.stringify([...rectIds].sort())
                          && JSON.stringify([...artIds].sort()) === JSON.stringify([...byId.keys()].sort());
                        bound = refsOk && sizeOk && idsOk && (art.controls ?? []).length > 0 && (art.controls ?? []).every((c) => {
                          const s = byId.get(c.id);
                          if (!s || c.source !== "screenshot") return false;
                          // A clipped rect measures only the visible
                          // part of the declared control: never credit.
                          if (s.clipped) return false;
                          const ar = rectsById.get(c.id);
                          if (!ar || !s.rect || s.rect.x !== ar.x || s.rect.y !== ar.y || s.rect.w !== ar.w || s.rect.h !== ar.h) return false;
                          if ((s.hex ?? "").toUpperCase() !== String(c.hex ?? "").toUpperCase()) return false;
                          if (c.role !== undefined && s.role !== c.role) return false;
                          if (c.rgb !== undefined && JSON.stringify(s.rgb) !== JSON.stringify(c.rgb)) return false;
                          if (c.pixels_sampled !== undefined && s.pixels_sampled !== c.pixels_sampled) return false;
                          return true;
                        });
                      }
                    } finally {
                      rmSync(tmpDir, { recursive: true, force: true });
                    }
                  }
                } catch { bound = false; }
                if (!bound) { reasons.push(`CAPTURE_ARTIFACT_MISMATCH${suffix}`); evidenceBad = true; }
              }
            }
            }
          }
        }
      }
      const isoOk = isIso(ev.capturedAt);
      const at = isoOk ? new Date(ev.capturedAt) : null;
      if (!isoOk || Number.isNaN(at.getTime())) { reasons.push(`EVIDENCE_UNDATED:${rk}`); evidenceBad = true; }
      else if (at.getTime() > now.getTime()) { reasons.push(`EVIDENCE_FUTURE:${rk}`); evidenceBad = true; }
      else if (now.getTime() - at.getTime() > maxAgeMs) { reasons.push(`EVIDENCE_STALE:${rk}`); evidenceBad = true; }
      else if (bundleAppliedAt !== null && at.getTime() <= bundleAppliedAt) {
        reasons.push(`EVIDENCE_PREDATES_FIX:${rk}`); evidenceBad = true;
      }
      else if (bundleNextAppliedAt !== null && at.getTime() >= bundleNextAppliedAt) {
        reasons.push(`EVIDENCE_AFTER_NEXT_FIX:${rk}`); evidenceBad = true;
      }
      if (mtime !== undefined) {
        if (mtime > now.getTime()) { reasons.push(`EVIDENCE_FUTURE:${rk}`); evidenceBad = true; }
        else if (now.getTime() - mtime > maxAgeMs) { reasons.push(`EVIDENCE_STALE:${rk}`); evidenceBad = true; }
        else if (bundleAppliedAt !== null && mtime <= bundleAppliedAt) {
          reasons.push(`EVIDENCE_PREDATES_FIX:${rk}`); evidenceBad = true;
        }
        else if (bundleNextAppliedAt !== null && mtime >= bundleNextAppliedAt) {
          reasons.push(`EVIDENCE_AFTER_NEXT_FIX:${rk}`); evidenceBad = true;
        }
      }
    }
  }

  if (ledger.rounds >= 1) {
    const snapBlocking = [...it[it.length - 1].blocking].sort();
    const ledgerBlocking = [...blocking].sort();
    if (JSON.stringify(snapBlocking) !== JSON.stringify(ledgerBlocking)) reasons.push("BLOCKING_MISMATCH");
  }
  if (blocking.length > 0) reasons.push("BLOCKING_REMAINING");

  let verdict;
  if (evidenceBad) verdict = "NOT VERIFIED";
  else if (reasons.length > 0) verdict = "fail";
  else verdict = "pass";

  const claimedVerdict = typeof ledger.verdict === "string" ? ledger.verdict : null;
  if (claimedVerdict === "pass" && verdict !== "pass") reasons.push("CLAIMED_PASS_MISMATCH");

  return { verdict, claimedVerdict, reasons, rounds: ledger.rounds, blocking, stops };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const ledger = readJson(args.ledger, "ledger");
  const ledgerDir = dirname(resolve(args.ledger));
  if (args.out) {
    const inputs = [resolve(args.ledger)];
    if (Array.isArray(ledger.evidence)) {
      for (const e of ledger.evidence) {
        if (e && typeof e === "object" && typeof e.ref === "string" && e.ref.trim() !== "") inputs.push(resolve(ledgerDir, e.ref));
      }
    }
    const outPath = resolve(args.out);
    const canon = (x) => { try { return realpathSync(x); } catch { return x; } };
    const outCanon = canon(outPath);
    let outStat = null;
    try { outStat = statSync(outPath); } catch { outStat = null; }
    const clash = inputs.some((input) => {
      if (canon(input) === outCanon) return true;
      if (!outStat) return false;
      try { const st = statSync(input); return st.dev === outStat.dev && st.ino === outStat.ino; } catch { return false; }
    });
    if (clash) fail("UsageError", `--out must not overwrite a verified input (ledger or evidence file, incl. via symlink/hardlink). ${USAGE}`);
  }
  const report = evaluate(ledger, args.maxAgeHours, ledgerDir);
  const bytes = JSON.stringify(report, null, 2) + "\n";
  if (args.out) writeFileSync(args.out, bytes);
  process.stdout.write(bytes);
  process.exit(report.verdict === "pass" ? 0 : 1);
}

try {
  main();
} catch (e) {
  // Named usage/ledger errors exit 2 with no report, mirroring grade.mjs.
  if (e && /^(UsageError|LedgerError):/.test(String(e.message))) {
    process.stderr.write(String(e.message) + "\n");
    process.exit(2);
  }
  throw e;
}
