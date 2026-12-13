// Seam under test: the CLI `node scripts/apel/verdict-check.mjs
// --ledger <ledger.json> [--out <report.json>]` recomputes the verdict
// artifact mechanically (exit 0 pass / 1 fail, NOT VERIFIED, or blocked /
// 2 malformed). Evidence refs are real files beside the ledger whose
// sha256 must match, checked against the real clock. Covers the R3-05
// boundaries: judge read-only, per-round operator ASK gate, 3-round
// cap, anti-thrash anywhere in sequence, missing/stale/mismatched
// evidence.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CHECK = fileURLToPath(new URL("../../scripts/apel/verdict-check.mjs", import.meta.url));
const sha = (bytes) => "sha256:" + createHash("sha256").update(bytes).digest("hex");
const NOW_MS = Date.now();
const at = (offsetMin) => new Date(NOW_MS + offsetMin * 60000).toISOString();
const CAPTURE_BYTES = Buffer.from("fake-capture-bytes");
const GRADER_BYTES = Buffer.from(JSON.stringify({ task_id: "t1", verdict: "pass", checks: [] }));
const GRADER_FAIL_BYTES = Buffer.from(JSON.stringify({ task_id: "t1", verdict: "fail", checks: [] }));
const GRADER_OTHER_TASK_BYTES = Buffer.from(JSON.stringify({ task_id: "other", verdict: "pass", checks: [] }));

function confirmations(rounds, by = "operator") {
  return Array.from({ length: rounds }, (_, i) => ({ round: i + 1, confirmedBy: by, confirmedAt: at(-270 + i * 60), fixSet: ["F1"] }));
}

function baseLedger(over = {}) {
  return {
    taskId: "t1",
    verdict: "pass",
    rounds: 1,
    judge: { role: "judge", readOnly: true, freshContext: true, mutations: [] },
    askGate: { confirmations: confirmations(1) },
    initialBlocking: ["F1"],
    iterations: [{ round: 1, blocking: [], improved: true, appliedAt: at(-240), appliedFixes: ["F1"] }],
    blocking: [],
    evidence: [
      { kind: "capture", ref: "capture.bin", hash: sha(CAPTURE_BYTES), capturedAt: at(-60) },
      { kind: "grader", ref: "grader-report.json", hash: sha(GRADER_BYTES), capturedAt: at(-30) },
    ],
    ...over,
  };
}

function runLedger(ledger, extraArgs = [], opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), "apel-verdict-"));
  try {
    writeFileSync(join(dir, "capture.bin"), CAPTURE_BYTES);
    if (opts.captureMtimeMs !== undefined) {
      const d = new Date(opts.captureMtimeMs);
      utimesSync(join(dir, "capture.bin"), d, d);
    }
    writeFileSync(join(dir, "grader-report.json"), opts.graderBytes ?? GRADER_BYTES);
    const path = join(dir, "ledger.json");
    const out = join(dir, "report.json");
    writeFileSync(path, JSON.stringify(ledger));
    const r = spawnSync(process.execPath, [CHECK, "--ledger", path, "--out", out, ...extraArgs]);
    const reportBytes = existsSync(out) ? readFileSync(out) : null;
    return {
      status: r.status,
      stdout: r.stdout.toString("utf8"),
      stderr: r.stderr.toString("utf8"),
      reportBytes,
      report: reportBytes ? JSON.parse(reportBytes.toString("utf8")) : null,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("apel verdict-check", () => {
  test("happy path: pass verdict, exit 0, deterministic report bytes", () => {
    const a = runLedger(baseLedger());
    assert.equal(a.status, 0, a.stderr);
    assert.equal(a.report.verdict, "pass");
    assert.deepEqual(a.report.reasons, []);
    const b = runLedger(baseLedger());
    assert.equal(a.reportBytes.toString("utf8"), b.reportBytes.toString("utf8"));
  });

  test("judge mutation recorded blocks the verdict", () => {
    const l = baseLedger({ judge: { role: "judge", readOnly: true, freshContext: true, mutations: ["src/edited-by-judge.js"] } });
    const r = runLedger(l);
    assert.equal(r.status, 1);
    assert.equal(r.report.verdict, "fail");
    assert.ok(r.report.reasons.includes("JUDGE_MUTATION"));
  });

  test("judge not read-only or not fresh-context cannot pass", () => {
    const r1 = runLedger(baseLedger({ judge: { role: "judge", readOnly: false, freshContext: true } }));
    assert.equal(r1.report.verdict, "fail");
    assert.ok(r1.report.reasons.includes("JUDGE_NOT_READONLY"));
    const r2 = runLedger(baseLedger({ judge: { role: "judge", readOnly: true, freshContext: false } }));
    assert.equal(r2.report.verdict, "fail");
    assert.ok(r2.report.reasons.includes("JUDGE_NOT_FRESH"));
  });

  test("ASK gate: every fix round needs its own operator confirmation", () => {
    const noAsk = runLedger(baseLedger({ askGate: undefined }));
    assert.equal(noAsk.report.verdict, "fail");
    assert.ok(noAsk.report.reasons.includes("ASK_GATE"));
    const selfAsk = runLedger(baseLedger({ askGate: { confirmations: confirmations(1, "builder") } }));
    assert.equal(selfAsk.report.verdict, "fail");
    assert.ok(selfAsk.report.reasons.includes("ASK_GATE"));
    const partial = runLedger(baseLedger({
      rounds: 2,
      iterations: [{ round: 1, blocking: [], improved: true, appliedAt: at(-240), appliedFixes: ["F1"] }, { round: 2, blocking: [], improved: true, appliedAt: at(-180), appliedFixes: ["F1"] }],
      askGate: { confirmations: confirmations(1) },
    }));
    assert.equal(partial.report.verdict, "fail");
    assert.ok(partial.report.reasons.includes("ASK_GATE"));
    const zeroRounds = runLedger(baseLedger({ rounds: 0, iterations: [], askGate: undefined }));
    assert.equal(zeroRounds.report.verdict, "pass");
  });

  test("round cap: rounds over 3 stop mechanically", () => {
    const r = runLedger(baseLedger({
      rounds: 4,
      iterations: [1, 2, 3, 4].map((n) => ({ round: n, blocking: [], improved: true, appliedAt: at(-300 + n * 60), appliedFixes: ["F1"] })),
      askGate: { confirmations: confirmations(4) },
    }));
    assert.equal(r.status, 1);
    assert.equal(r.report.verdict, "fail");
    assert.ok(r.report.reasons.includes("CAP_EXCEEDED"));
    assert.ok(r.report.stops.includes("CAP"));
  });

  test("anti-thrash: any consecutive non-improving pair stops the loop", () => {
    const l = baseLedger({
      rounds: 3,
      verdict: "fail",
      iterations: [
        { round: 1, blocking: ["F1"], improved: false, appliedAt: at(-240), appliedFixes: ["F1"] },
        { round: 2, blocking: ["F1"], improved: false, appliedAt: at(-180), appliedFixes: ["F1"] },
        { round: 3, blocking: ["F1"], improved: true, appliedAt: at(-120), appliedFixes: ["F1"] },
      ],
      askGate: { confirmations: confirmations(3) },
      blocking: ["F1"],
    });
    const r = runLedger(l);
    assert.equal(r.report.verdict, "fail");
    assert.ok(r.report.reasons.includes("ANTI_THRASH"));
    assert.ok(r.report.stops.includes("ANTI_THRASH"));
  });

  test("iterations must snapshot every claimed round (malformed otherwise)", () => {
    const r = runLedger(baseLedger({ iterations: [] }));
    assert.equal(r.status, 2);
    assert.equal(r.report, null);
  });

  test("missing evidence is NOT VERIFIED, never pass", () => {
    const l = baseLedger({ evidence: [{ kind: "capture", ref: "capture.bin", hash: sha(CAPTURE_BYTES), capturedAt: at(-60) }] });
    const r = runLedger(l);
    assert.equal(r.status, 1);
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.includes("EVIDENCE_MISSING:grader"));
  });

  test("stale evidence is NOT VERIFIED; wider max-age admits it", () => {
    const l = baseLedger({ rounds: 0, iterations: [], askGate: undefined });
    const r = runLedger(l, [], { captureMtimeMs: Date.now() - 48 * 3600_000 });
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.includes("EVIDENCE_STALE:capture"));
    const r2 = runLedger(l, ["--max-age-hours", "72"], { captureMtimeMs: Date.now() - 48 * 3600_000 });
    assert.equal(r2.report.verdict, "pass");
  });

  test("unhashed or digest-mismatched evidence is NOT VERIFIED", () => {
    const l1 = baseLedger();
    delete l1.evidence[1].hash;
    const r1 = runLedger(l1);
    assert.equal(r1.report.verdict, "NOT VERIFIED");
    assert.ok(r1.report.reasons.includes("EVIDENCE_UNHASHED:grader"));
    const l2 = baseLedger();
    l2.evidence[0].hash = sha(Buffer.from("different-bytes"));
    const r2 = runLedger(l2);
    assert.equal(r2.report.verdict, "NOT VERIFIED");
    assert.ok(r2.report.reasons.includes("EVIDENCE_HASH_MISMATCH:capture"));
  });

  test("evidence ref escaping the ledger directory is NOT VERIFIED", () => {
    const l = baseLedger();
    l.evidence[0].ref = "../capture.bin";
    const r = runLedger(l);
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.includes("EVIDENCE_REF_ESCAPE:capture"));
  });

  test("future capturedAt is NOT VERIFIED", () => {
    const l = baseLedger();
    l.evidence[0].capturedAt = at(60);
    const r = runLedger(l);
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.includes("EVIDENCE_FUTURE:capture"));
  });

  test("malformed snapshots exit 2 (null, wrong round, missing improved)", () => {
    assert.equal(runLedger(baseLedger({ iterations: [null] })).status, 2);
    assert.equal(runLedger(baseLedger({ iterations: [{ round: 9, improved: true }] })).status, 2);
    assert.equal(runLedger(baseLedger({ iterations: [{ round: 1 }] })).status, 2);
    assert.equal(runLedger(baseLedger({ iterations: [{ round: 1, improved: true, appliedAt: at(-240), appliedFixes: ["F1"] }] })).status, 2);
    assert.equal(runLedger(baseLedger({ iterations: [{ round: 1, improved: true }] })).status, 2);
  });

  test("confirmation after the fix was applied does not count", () => {
    const l = baseLedger({ askGate: { confirmations: [{ round: 1, confirmedBy: "operator", confirmedAt: at(-30), fixSet: ["F1"] }] } });
    const r = runLedger(l);
    assert.equal(r.report.verdict, "fail");
    assert.ok(r.report.reasons.includes("ASK_GATE"));
    const sameInstant = baseLedger({ askGate: { confirmations: [{ round: 1, confirmedBy: "operator", confirmedAt: at(-240), fixSet: ["F1"] }] } });
    assert.ok(runLedger(sameInstant).report.reasons.includes("ASK_GATE"));
    const nul = baseLedger({ askGate: { confirmations: [{ round: 1, confirmedBy: "operator", confirmedAt: null, fixSet: ["F1"] }] } });
    assert.ok(runLedger(nul).report.reasons.includes("ASK_GATE"));
  });

  test("confirmation predating the previous fix does not cover a later round", () => {
    const l = baseLedger({
      rounds: 2,
      iterations: [
        { round: 1, blocking: [], improved: true, appliedAt: at(-240), appliedFixes: ["F1"] },
        { round: 2, blocking: [], improved: true, appliedAt: at(-180), appliedFixes: ["F1"] },
      ],
      askGate: { confirmations: [
        { round: 1, confirmedBy: "operator", confirmedAt: at(-270), fixSet: ["F1"] },
        { round: 2, confirmedBy: "operator", confirmedAt: at(-250), fixSet: ["F1"] },
      ] },
    });
    const r = runLedger(l);
    assert.equal(r.report.verdict, "fail");
    assert.ok(r.report.reasons.includes("ASK_GATE"));
    const unordered = baseLedger({
      rounds: 2,
      iterations: [
        { round: 1, blocking: [], improved: true, appliedAt: at(-180), appliedFixes: ["F1"] },
        { round: 2, blocking: [], improved: true, appliedAt: at(-240), appliedFixes: ["F1"] },
      ],
      askGate: { confirmations: confirmations(2) },
    });
    assert.equal(runLedger(unordered).status, 2);
  });

  test("confirmation for a different fix set does not authorize the round", () => {
    const l = baseLedger({ askGate: { confirmations: [{ round: 1, confirmedBy: "operator", confirmedAt: at(-270), fixSet: ["F9"] }] } });
    const r = runLedger(l);
    assert.equal(r.report.verdict, "fail");
    assert.ok(r.report.reasons.includes("ASK_GATE"));
  });

  test("declared improvement contradicted by snapshots is recomputed", () => {
    const l = baseLedger({
      rounds: 2,
      initialBlocking: ["F1"],
      iterations: [
        { round: 1, blocking: ["F1"], improved: true, appliedAt: at(-240), appliedFixes: ["F1"] },
        { round: 2, blocking: ["F1"], improved: true, appliedAt: at(-180), appliedFixes: ["F1"] },
      ],
      askGate: { confirmations: confirmations(2) },
      blocking: ["F1"],
      verdict: "fail",
    });
    const r = runLedger(l);
    assert.ok(r.report.reasons.includes("IMPROVED_MISMATCH"));
    assert.ok(r.report.reasons.includes("ANTI_THRASH"));
  });

  test("final snapshot blocking must match ledger blocking", () => {
    const r = runLedger(baseLedger({ blocking: ["F1"] }));
    assert.ok(r.report.reasons.includes("BLOCKING_MISMATCH"));
  });

  test("failing grader report cannot produce a pass", () => {
    const l = baseLedger();
    l.evidence[1].hash = sha(GRADER_FAIL_BYTES);
    const r = runLedger(l, [], { graderBytes: GRADER_FAIL_BYTES });
    assert.equal(r.report.verdict, "fail");
    assert.ok(r.report.reasons.includes("GRADER_NOT_PASS"));
  });

  test("grader report for another task cannot pass this ledger", () => {
    const l = baseLedger();
    l.evidence[1].hash = sha(GRADER_OTHER_TASK_BYTES);
    const r = runLedger(l, [], { graderBytes: GRADER_OTHER_TASK_BYTES });
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.includes("GRADER_NOT_PASS"));
  });

  test("evidence predating the last fix is NOT VERIFIED", () => {
    const l = baseLedger();
    l.evidence[0].capturedAt = at(-300);
    const r = runLedger(l);
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.includes("EVIDENCE_PREDATES_FIX:capture"));
    const l2 = baseLedger();
    const r2 = runLedger(l2, [], { captureMtimeMs: Date.now() - 300 * 60000 });
    assert.equal(r2.report.verdict, "NOT VERIFIED");
    assert.ok(r2.report.reasons.includes("EVIDENCE_PREDATES_FIX:capture"));
  });

  test("nonexistent calendar dates are not valid ISO timestamps", () => {
    const l = baseLedger();
    l.evidence[0].capturedAt = "2026-02-30T11:00:00Z";
    const r = runLedger(l);
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.includes("EVIDENCE_UNDATED:capture"));
  });

  test("duplicate evidence kind is NOT VERIFIED; non-ISO timestamps rejected", () => {
    const l = baseLedger();
    l.evidence.push({ ...l.evidence[0], hash: sha(Buffer.from("other")) });
    const r = runLedger(l);
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.includes("EVIDENCE_DUPLICATE:capture"));
    const l2 = baseLedger();
    l2.evidence[0].capturedAt = "Dec 12 2026 11:00";
    const r2 = runLedger(l2);
    assert.equal(r2.report.verdict, "NOT VERIFIED");
    assert.ok(r2.report.reasons.includes("EVIDENCE_UNDATED:capture"));
  });

  test("max-age-hours with non-finite millisecond conversion exits 2", () => {
    const r = runLedger(baseLedger(), ["--max-age-hours", "1e308"]);
    assert.equal(r.status, 2);
  });

  test("claimed pass with blocking findings recomputes to fail", () => {
    const r = runLedger(baseLedger({ blocking: ["F1"] }));
    assert.equal(r.report.verdict, "fail");
    assert.ok(r.report.reasons.includes("BLOCKING_REMAINING"));
    assert.ok(r.report.reasons.includes("CLAIMED_PASS_MISMATCH"));
    assert.equal(r.report.claimedVerdict, "pass");
  });

  test("missing ledger.blocking exits 2", () => {
    const l = baseLedger();
    delete l.blocking;
    assert.equal(runLedger(l).status, 2);
  });

  test("--out over a verified input is refused and leaves it intact", () => {
    const dir = mkdtempSync(join(tmpdir(), "apel-verdict-out-"));
    try {
      writeFileSync(join(dir, "capture.bin"), CAPTURE_BYTES);
      writeFileSync(join(dir, "grader-report.json"), GRADER_BYTES);
      const path = join(dir, "ledger.json");
      const before = JSON.stringify(baseLedger());
      writeFileSync(path, before);
      const r = spawnSync(process.execPath, [CHECK, "--ledger", path, "--out", path]);
      assert.equal(r.status, 2);
      assert.equal(readFileSync(path, "utf8"), before);
      const r2 = spawnSync(process.execPath, [CHECK, "--ledger", path, "--out", join(dir, "capture.bin")]);
      assert.equal(r2.status, 2);
      assert.ok(readFileSync(join(dir, "capture.bin")).equals(CAPTURE_BYTES));
      const linkPath = join(dir, "out-link.json");
      symlinkSync(join(dir, "capture.bin"), linkPath);
      const r3 = spawnSync(process.execPath, [CHECK, "--ledger", path, "--out", linkPath]);
      assert.equal(r3.status, 2);
      assert.ok(readFileSync(join(dir, "capture.bin")).equals(CAPTURE_BYTES));
      const hardPath = join(dir, "ledger-hard.json");
      linkSync(path, hardPath);
      const r4 = spawnSync(process.execPath, [CHECK, "--ledger", path, "--out", hardPath]);
      assert.equal(r4.status, 2);
      assert.equal(readFileSync(path, "utf8"), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("malformed ledger exits 2 without a report", () => {
    const r = runLedger({ rounds: 1 });
    assert.equal(r.status, 2);
    assert.equal(r.report, null);
  });
});
