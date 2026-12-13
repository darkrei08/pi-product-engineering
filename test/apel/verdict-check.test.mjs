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
function capturePpm() {
  const W = 100, H = 80;
  const px = new Uint8Array(W * H * 3);
  const fill = (x0, y0, w, h, rgb) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
      const o = (y * W + x) * 3; px[o] = rgb[0]; px[o + 1] = rgb[1]; px[o + 2] = rgb[2];
    }
  };
  fill(0, 0, W, H, [128, 128, 128]);
  fill(10, 10, 48, 20, [37, 99, 235]);
  fill(60, 10, 30, 20, [255, 255, 255]);
  return Buffer.concat([Buffer.from(`P6\n${W} ${H}\n255\n`, "ascii"), Buffer.from(px)]);
}
const CAPTURE_BYTES = capturePpm();
const ARTIFACT_BYTES = Buffer.from(JSON.stringify({
  meta: { size: { width: 100, height: 80 } },
  controls: [
    { id: "button", role: "button", hex: "#2563EB", rgb: [37, 99, 235], source: "screenshot", pixels_sampled: 828 },
    { id: "input", role: "input", hex: "#FFFFFF", rgb: [255, 255, 255], source: "screenshot", pixels_sampled: 504 },
  ],
  rects: [
    { id: "button", x: 10, y: 10, w: 48, h: 20 },
    { id: "input", x: 60, y: 10, w: 30, h: 20 },
  ],
}));
const PASS_SPEC = Buffer.from(JSON.stringify({ task_id: "t1", checks: [{ id: "c1", kind: "contrast", fg_ref: "controls.button.hex", bg_ref: "controls.input.hex", min: 4.5 }] }));
const FAIL_SPEC = Buffer.from(JSON.stringify({ task_id: "t1", checks: [{ id: "c1", kind: "contrast", fg_ref: "controls.button.hex", bg_ref: "controls.input.hex", min: 21 }] }));
// Byte-identical to grade.mjs output for PASS_SPEC/ARTIFACT_BYTES
// (verdict-check re-runs the grader and compares bytes).
const GRADER_BYTES = Buffer.from(`{
  "task_id": "t1",
  "verdict": "pass",
  "artifact_sha256": "sha256:94a03a96613a32e65cf70f706148b4cd6556a7ea145b7df3895e041cb665ff5a",
  "checks": [
    {
      "id": "c1",
      "kind": "contrast",
      "measured": 5.17,
      "threshold": 4.5,
      "pass": true
    }
  ]
}
`);
const GRADER_FAIL_BYTES = Buffer.from(`{
  "task_id": "t1",
  "verdict": "fail",
  "artifact_sha256": "sha256:94a03a96613a32e65cf70f706148b4cd6556a7ea145b7df3895e041cb665ff5a",
  "checks": [
    {
      "id": "c1",
      "kind": "contrast",
      "measured": 5.17,
      "threshold": 21,
      "pass": false
    }
  ]
}
`);
const GRADER_OTHER_TASK_BYTES = Buffer.from(JSON.stringify({ task_id: "other", verdict: "pass", artifact_sha256: sha(ARTIFACT_BYTES), checks: [{ id: "c1", kind: "contrast", measured: 5.17, threshold: 4.5, pass: true }] }));
const GRADER_BARE_BYTES = Buffer.from(JSON.stringify({ task_id: "t1", verdict: "pass" }));

function bundle(round, capturedAt) {
  return [
    { kind: "capture", ref: `capture-r${round}.bin`, hash: sha(CAPTURE_BYTES), capturedAt, viewport: { width: 1280, height: 800, deviceScaleFactor: 2 }, round },
    { kind: "grader", ref: `grader-report-r${round}.json`, hash: sha(GRADER_BYTES), capturedAt, round },
    { kind: "artifact", ref: `artifact-r${round}.json`, hash: sha(ARTIFACT_BYTES), capturedAt, round },
    { kind: "spec", ref: `grader-spec-r${round}.json`, hash: sha(PASS_SPEC), capturedAt, round },
  ];
}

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
      { kind: "capture", ref: "capture.bin", hash: sha(CAPTURE_BYTES), capturedAt: at(-60), viewport: { width: 1280, height: 800, deviceScaleFactor: 2 } },
      { kind: "grader", ref: "grader-report.json", hash: sha(GRADER_BYTES), capturedAt: at(-30) },
      { kind: "artifact", ref: "artifact.json", hash: sha(ARTIFACT_BYTES), capturedAt: at(-45) },
      { kind: "spec", ref: "grader-spec.json", hash: sha(PASS_SPEC), capturedAt: at(-50) },
    ],
    ...over,
  };
}

function runLedger(ledger, extraArgs = [], opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), "apel-verdict-"));
  try {
    writeFileSync(join(dir, "capture.bin"), opts.captureBytes ?? CAPTURE_BYTES);
    writeFileSync(join(dir, "artifact.json"), opts.artifactBytes ?? ARTIFACT_BYTES);
    writeFileSync(join(dir, "grader-spec.json"), opts.specBytes ?? PASS_SPEC);
    writeFileSync(join(dir, "grader-report.json"), opts.graderBytes ?? GRADER_BYTES);
    // Per-round refs: write each entry's file (bytes by kind) and set
    // its mtime to the entry's capturedAt, so multi-round bundles
    // sit inside their own fix windows.
    const bytesByKind = {
      capture: opts.captureBytes ?? CAPTURE_BYTES,
      artifact: opts.artifactBytes ?? ARTIFACT_BYTES,
      spec: opts.specBytes ?? PASS_SPEC,
      grader: opts.graderBytes ?? GRADER_BYTES,
    };
    for (const e of ledger.evidence ?? []) {
      if (!e || typeof e.ref !== "string" || !bytesByKind[e.kind]) continue;
      const p = join(dir, e.ref);
      if (!existsSync(p)) writeFileSync(p, bytesByKind[e.kind]);
      const d = new Date(e.capturedAt);
      if (!Number.isNaN(d.getTime())) utimesSync(p, d, d);
    }
    if (opts.captureMtimeMs !== undefined) {
      const d = new Date(opts.captureMtimeMs);
      utimesSync(join(dir, "capture.bin"), d, d);
    }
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
      evidence: [...bundle(1, at(-230)), ...bundle(2, at(-60))],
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
      evidence: [...bundle(1, at(-230)), ...bundle(2, at(-170)), ...bundle(3, at(-110)), ...bundle(4, at(-30))],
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
      evidence: [...bundle(1, at(-230)), ...bundle(2, at(-170)), ...bundle(3, at(-60))],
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
      evidence: [...bundle(1, at(-230)), ...bundle(2, at(-60))],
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
    l.evidence.find((e) => e.kind === "spec").hash = sha(FAIL_SPEC);
    const r = runLedger(l, [], { graderBytes: GRADER_FAIL_BYTES, specBytes: FAIL_SPEC });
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

  test("bare grader JSON without checks structure is NOT VERIFIED", () => {
    const l = baseLedger();
    l.evidence[1].hash = sha(GRADER_BARE_BYTES);
    const r = runLedger(l, [], { graderBytes: GRADER_BARE_BYTES });
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.includes("GRADER_NOT_PASS"));
  });

  test("hand-made grader pass with null measured/threshold is NOT VERIFIED", () => {
    const crafted = Buffer.from(JSON.stringify({ task_id: "t1", verdict: "pass", checks: [{ id: "c1", kind: "within_bounds", measured: null, threshold: null, pass: true }] }));
    const l = baseLedger();
    l.evidence[1].hash = sha(crafted);
    const r = runLedger(l, [], { graderBytes: crafted });
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.includes("GRADER_NOT_PASS"));
    const inconsistent = Buffer.from(JSON.stringify({ task_id: "t1", verdict: "pass", checks: [{ id: "c1", kind: "contrast", measured: 2.0, threshold: 4.5, pass: true }] }));
    const l2 = baseLedger();
    l2.evidence[1].hash = sha(inconsistent);
    const r2 = runLedger(l2, [], { graderBytes: inconsistent });
    assert.equal(r2.report.verdict, "NOT VERIFIED");
  });

  test("grader report not bound to the bundle artifact is NOT VERIFIED", () => {
    const unbound = Buffer.from(JSON.stringify({ task_id: "t1", verdict: "pass", artifact_sha256: sha(Buffer.from("other-artifact")), checks: [{ id: "c1", kind: "contrast", measured: 5.17, threshold: 4.5, pass: true }] }));
    const l = baseLedger();
    l.evidence[1].hash = sha(unbound);
    const r = runLedger(l, [], { graderBytes: unbound });
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.includes("GRADER_NOT_PASS"));
  });

  test("swapped capture with updated hash still fails sampler binding", () => {
    const gray = Buffer.from(capturePpm().map((b, i) => (i < 14 ? b : 128)));
    const l = baseLedger();
    l.evidence[0].hash = sha(gray);
    const r = runLedger(l, [], { captureBytes: gray });
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.some((x) => x.startsWith("CAPTURE_ARTIFACT_MISMATCH")), JSON.stringify(r.report.reasons));
  });

  test("inferred (unmeasured) control token is not credited", () => {
    const inferred = Buffer.from(ARTIFACT_BYTES.toString("utf8").replace('"source":"screenshot"', '"source":"inferred"'));
    const report = Buffer.from(`{
  "task_id": "t1",
  "verdict": "pass",
  "artifact_sha256": "sha256:0558cef9accf9cdb8764eb09f393597182e14eef6da324b8ff97beb8e02c4e03",
  "checks": [
    {
      "id": "c1",
      "kind": "contrast",
      "measured": 5.17,
      "threshold": 4.5,
      "pass": true
    }
  ]
}
`);
    const l = baseLedger();
    l.evidence.find((e) => e.kind === "artifact").hash = sha(inferred);
    l.evidence[1].hash = sha(report);
    const r = runLedger(l, [], { artifactBytes: inferred, graderBytes: report });
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.some((x) => x.startsWith("CAPTURE_ARTIFACT_MISMATCH")), JSON.stringify(r.report.reasons));
  });

  test("present/absent spec checks are not credited from unbundled files", () => {
    const presentSpec = Buffer.from(JSON.stringify({ task_id: "t1", checks: [{ id: "c1", kind: "present", pattern: "button", in: "artifact.json" }] }));
    const report = Buffer.from(`{
  "task_id": "t1",
  "verdict": "pass",
  "artifact_sha256": "sha256:94a03a96613a32e65cf70f706148b4cd6556a7ea145b7df3895e041cb665ff5a",
  "checks": [
    {
      "id": "c1",
      "kind": "present",
      "measured": 3,
      "threshold": 1,
      "pass": true
    }
  ]
}
`);
    const l = baseLedger();
    l.evidence[1].hash = sha(report);
    l.evidence.find((e) => e.kind === "spec").hash = sha(presentSpec);
    const r = runLedger(l, [], { graderBytes: report, specBytes: presentSpec });
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.includes("GRADER_NOT_PASS"));
  });

  test("builder-added artifact field credited by token_equals is not verified", () => {
    const custom = Buffer.from(ARTIFACT_BYTES.toString("utf8").replace('"pixels_sampled":828', '"pixels_sampled":828,"custom":999'));
    const spec = Buffer.from(JSON.stringify({ task_id: "t1", checks: [{ id: "c1", kind: "token_equals", ref: "controls.button.custom", equals: 999 }] }));
    const report = Buffer.from(`{
  "task_id": "t1",
  "verdict": "pass",
  "artifact_sha256": "sha256:29da057af621a2fa756cf7a9b3556cb2281620412ed9485d28ee43194a8b72f1",
  "checks": [
    {
      "id": "c1",
      "kind": "token_equals",
      "measured": 999,
      "threshold": 999,
      "pass": true
    }
  ]
}
`);
    const l = baseLedger();
    l.evidence.find((e) => e.kind === "artifact").hash = sha(custom);
    l.evidence[1].hash = sha(report);
    l.evidence.find((e) => e.kind === "spec").hash = sha(spec);
    const r = runLedger(l, [], { artifactBytes: custom, graderBytes: report, specBytes: spec });
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.some((x) => x.startsWith("CAPTURE_ARTIFACT_MISMATCH")), JSON.stringify(r.report.reasons));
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

  test("capture without viewport is NOT VERIFIED", () => {
    const l = baseLedger();
    delete l.evidence[0].viewport;
    const r = runLedger(l);
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.includes("EVIDENCE_UNVIEWPORTED:capture"));
  });

  test("per-round bundles verify independently; stale round-1 bundle fails", () => {
    const l = baseLedger({
      rounds: 2,
      iterations: [
        { round: 1, blocking: ["F1"], improved: false, appliedAt: at(-240), appliedFixes: ["F1"] },
        { round: 2, blocking: [], improved: true, appliedAt: at(-180), appliedFixes: ["F1"] },
      ],
      askGate: { confirmations: confirmations(2) },
      evidence: [
        { kind: "capture", ref: "capture-r1.bin", hash: sha(CAPTURE_BYTES), capturedAt: at(-200), viewport: { width: 1280, height: 800, deviceScaleFactor: 2 }, round: 1 },
        { kind: "grader", ref: "grader-report-r1.json", hash: sha(GRADER_BYTES), capturedAt: at(-190), round: 1 },
        { kind: "capture", ref: "capture.bin", hash: sha(CAPTURE_BYTES), capturedAt: at(-60), viewport: { width: 1280, height: 800, deviceScaleFactor: 2 } },
        { kind: "grader", ref: "grader-report.json", hash: sha(GRADER_BYTES), capturedAt: at(-30) },
        { kind: "artifact", ref: "artifact-r1.json", hash: sha(ARTIFACT_BYTES), capturedAt: at(-195), round: 1 },
        { kind: "artifact", ref: "artifact.json", hash: sha(ARTIFACT_BYTES), capturedAt: at(-45) },
        { kind: "spec", ref: "grader-spec-r1.json", hash: sha(PASS_SPEC), capturedAt: at(-195), round: 1 },
        { kind: "spec", ref: "grader-spec.json", hash: sha(PASS_SPEC), capturedAt: at(-50) },
      ],
    });
    const ok = runLedger(l);
    assert.equal(ok.report.verdict, "pass", JSON.stringify(ok.report));
    const stale = baseLedger({
      rounds: l.rounds,
      iterations: l.iterations,
      askGate: l.askGate,
      evidence: l.evidence.map((e) => (e.round === 1 && e.kind === "capture" ? { ...e, capturedAt: at(-300) } : e)),
    });
    const bad = runLedger(stale);
    assert.equal(bad.report.verdict, "NOT VERIFIED");
    assert.ok(bad.report.reasons.some((r) => r.startsWith("EVIDENCE_PREDATES_FIX:capture@r1")), JSON.stringify(bad.report.reasons));
  });

  test("unknown or malformed evidence entries are NOT VERIFIED", () => {
    const l = baseLedger();
    l.evidence.push({ kind: "trace", ref: "x.bin" });
    const r = runLedger(l);
    assert.equal(r.report.verdict, "NOT VERIFIED");
    assert.ok(r.report.reasons.includes("EVIDENCE_UNKNOWN"));
    const l2 = baseLedger();
    l2.evidence.push("junk");
    assert.ok(runLedger(l2).report.reasons.includes("EVIDENCE_UNKNOWN"));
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
