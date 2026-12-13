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
//   - capture/grader evidence must exist as files beside the ledger,
//     match its recorded sha256, be fresh by file mtime against the
//     real clock, and the grader report must be a pass for this
//     ledger's taskId; anything missing, mismatched, or stale yields
//     NOT VERIFIED.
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
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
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
  const mtimeByKind = {};
  for (const kind of ["capture", "grader"]) {
    const all = ledger.evidence.filter((e) => e && typeof e === "object" && e.kind === kind);
    if (all.length > 1) { reasons.push(`EVIDENCE_DUPLICATE:${kind}`); evidenceBad = true; continue; }
    const ev = all[0];
    if (!ev) { reasons.push(`EVIDENCE_MISSING:${kind}`); evidenceBad = true; continue; }
    if (typeof ev.ref !== "string" || ev.ref.trim() === "") { reasons.push(`EVIDENCE_MISSING:${kind}`); evidenceBad = true; }
    if (typeof ev.hash !== "string" || !HASH_RE.test(ev.hash)) { reasons.push(`EVIDENCE_UNHASHED:${kind}`); evidenceBad = true; }
    else if (typeof ev.ref === "string" && ev.ref.trim() !== "") {
      const target = resolve(ledgerDir, ev.ref);
      const rel = relative(ledgerDir, target);
      if (isAbsolute(ev.ref) || rel.startsWith(".." + sep) || rel === ".." || isAbsolute(rel)) {
        reasons.push(`EVIDENCE_REF_ESCAPE:${kind}`); evidenceBad = true;
      } else {
        let digest = null;
        let bytes = null;
        try {
          const real = realpathSync(target);
          const relReal = relative(realpathSync(ledgerDir), real);
          if (relReal.startsWith(".." + sep) || relReal === ".." || isAbsolute(relReal)) throw new Error("escape");
          bytes = readFileSync(real);
          mtimeByKind[kind] = statSync(real).mtimeMs;
          digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");
        } catch { digest = null; }
        if (digest !== ev.hash) { reasons.push(`EVIDENCE_HASH_MISMATCH:${kind}`); evidenceBad = true; }
        else if (kind === "grader") {
          // A passing ledger verdict requires a passing grader report
          // for this ledger's task: read the digest-verified file's
          // own verdict and task_id, never credit mere presence.
          let gReport = null;
          try { gReport = JSON.parse(bytes.toString("utf8")); } catch { gReport = null; }
          if (!gReport || gReport.task_id !== ledger.taskId) {
            // Malformed or foreign report: the evidence does not
            // attest this task at all, so NOT VERIFIED, not fail.
            reasons.push("GRADER_NOT_PASS"); evidenceBad = true;
          } else if (gReport.verdict !== "pass") {
            reasons.push("GRADER_NOT_PASS");
          }
        }
      }
    }
    const at = new Date(ev.capturedAt);
    if (!isIso(ev.capturedAt) || Number.isNaN(at.getTime())) { reasons.push(`EVIDENCE_UNDATED:${kind}`); evidenceBad = true; }
    else if (at.getTime() > now.getTime()) { reasons.push(`EVIDENCE_FUTURE:${kind}`); evidenceBad = true; }
    else if (now.getTime() - at.getTime() > maxAgeMs) { reasons.push(`EVIDENCE_STALE:${kind}`); evidenceBad = true; }
    else if (ledger.rounds >= 1 && at.getTime() < new Date(it[it.length - 1].appliedAt).getTime()) {
      reasons.push(`EVIDENCE_PREDATES_FIX:${kind}`); evidenceBad = true;
    }
    const mtime = mtimeByKind[kind];
    if (mtime !== undefined) {
      if (mtime - now.getTime() > 60_000) { reasons.push(`EVIDENCE_FUTURE:${kind}`); evidenceBad = true; }
      else if (now.getTime() - mtime > maxAgeMs) { reasons.push(`EVIDENCE_STALE:${kind}`); evidenceBad = true; }
      else if (ledger.rounds >= 1 && mtime < new Date(it[it.length - 1].appliedAt).getTime()) {
        reasons.push(`EVIDENCE_PREDATES_FIX:${kind}`); evidenceBad = true;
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
