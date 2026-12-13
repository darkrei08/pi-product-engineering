// E2E visual-evidence fixture (R3-06): a rendered artifact (synthetic
// PPM capture) flows sampler -> artifact -> grader -> verdict-check
// ledger, proving geometry/tokens are measured from rendered pixels
// (caller rects over the capture), never model-invented numbers, and
// that provenance (sha256 + capturedAt + viewport) binds the chain.
// A stale capture reference must yield NOT VERIFIED.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SAMPLE = join(ROOT, "scripts/apel/sample.mjs");
const GRADE = join(ROOT, "scripts/apel/grade.mjs");
const VERDICT_CHECK = join(ROOT, "scripts/apel/verdict-check.mjs");
const TASK_ID = "apel/visual-evidence-fixture";
const sha = (bytes) => "sha256:" + createHash("sha256").update(bytes).digest("hex");
const NOW_MS = Date.now();
const at = (offsetMin) => new Date(NOW_MS + offsetMin * 60000).toISOString();

const W = 100;
const H = 80;
const BUTTON = [37, 99, 235]; // #2563EB
const INPUT = [255, 255, 255];
const BG = [128, 128, 128];
const RECTS = {
  button: { x: 10, y: 10, w: 48, h: 20 },
  input: { x: 60, y: 10, w: 30, h: 20 },
};

function capturePpm() {
  const px = new Uint8Array(W * H * 3);
  const fill = (r, rgb) => {
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        const o = (y * W + x) * 3;
        px[o] = rgb[0]; px[o + 1] = rgb[1]; px[o + 2] = rgb[2];
      }
    }
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3;
      px[o] = BG[0]; px[o + 1] = BG[1]; px[o + 2] = BG[2];
    }
  }
  fill(RECTS.button, BUTTON);
  fill(RECTS.input, INPUT);
  return Buffer.concat([Buffer.from(`P6\n${W} ${H}\n255\n`, "ascii"), Buffer.from(px)]);
}

function run(args) {
  const r = spawnSync(process.execPath, args);
  return { status: r.status, stdout: r.stdout.toString("utf8"), stderr: r.stderr.toString("utf8") };
}

function buildChain(dir) {
  const ppm = capturePpm();
  const ppmPath = join(dir, "capture.ppm");
  writeFileSync(ppmPath, ppm);
  const specPath = join(dir, "sample-spec.json");
  writeFileSync(specPath, JSON.stringify({
    controls: [
      { id: "button", role: "button", rect: RECTS.button },
      { id: "input", role: "input", rect: RECTS.input },
    ],
  }));
  const sampled = run([SAMPLE, ppmPath, specPath]);
  assert.equal(sampled.status, 0, sampled.stderr);
  const capture = JSON.parse(sampled.stdout);
  const size = capture.meta?.size ?? { width: W, height: H };
  const artifact = {
    meta: { size },
    controls: capture.controls,
    rects: Object.entries(RECTS).map(([id, r]) => ({ id, ...r })),
  };
  const artifactPath = join(dir, "artifact.json");
  writeFileSync(artifactPath, JSON.stringify(artifact, null, 2));
  const graderSpec = {
    task_id: TASK_ID,
    checks: [
      { id: "token/button-hex", kind: "token_equals", ref: "controls.button.hex", equals: "#2563EB" },
      { id: "contrast/button", kind: "contrast", fg_ref: "controls.button.hex", bg_ref: "controls.input.hex", min: 4.5 },
      { id: "geometry/button-bounds", kind: "within_bounds", rect_ref: "rects.button", canvas_ref: "meta.size" },
      { id: "geometry/button-min", kind: "min_size", rect_ref: "rects.button", min_w: 44, min_h: 16 },
      { id: "geometry/no-overlap", kind: "no_overlap", a_ref: "rects.button", b_ref: "rects.input" },
    ],
  };
  const graderSpecPath = join(dir, "grader-spec.json");
  writeFileSync(graderSpecPath, JSON.stringify(graderSpec, null, 2));
  const reportPath = join(dir, "grader-report.json");
  const graded = run([GRADE, "--spec", graderSpecPath, "--artifact", artifactPath, "--out", reportPath]);
  assert.equal(graded.status, 0, graded.stderr);
  return { ppm, ppmPath, capture, artifactPath, reportPath };
}

function ledgerFor(dir, ppm, reportPath) {
  const reportBytes = readFileSync(reportPath);
  return {
    taskId: TASK_ID,
    verdict: "pass",
    rounds: 1,
    initialBlocking: ["F1"],
    judge: { role: "judge", readOnly: true, freshContext: true, mutations: [] },
    askGate: { confirmations: [{ round: 1, confirmedBy: "operator", confirmedAt: at(-270), fixSet: ["F1"] }] },
    iterations: [{ round: 1, blocking: [], improved: true, appliedAt: at(-240), appliedFixes: ["F1"] }],
    blocking: [],
    evidence: [
      { kind: "capture", ref: "capture.ppm", hash: sha(ppm), capturedAt: at(-60), viewport: { width: W, height: H, deviceScaleFactor: 1 } },
      { kind: "grader", ref: "grader-report.json", hash: sha(reportBytes), capturedAt: at(-30) },
      { kind: "artifact", ref: "artifact.json", hash: sha(readFileSync(join(dir, "artifact.json"))), capturedAt: at(-45) },
      { kind: "spec", ref: "grader-spec.json", hash: sha(readFileSync(join(dir, "grader-spec.json"))), capturedAt: at(-50) },
    ],
  };
}

describe("apel visual-evidence e2e fixture", () => {
  test("PPM -> sampler -> grader -> verdict-check passes with provenance", () => {
    const dir = mkdtempSync(join(tmpdir(), "apel-visual-"));
    try {
      const { ppm, capture, reportPath } = buildChain(dir);
      const button = capture.controls.find((c) => c.id === "button");
      assert.equal(button.hex, "#2563EB");
      assert.equal(button.source, "screenshot");
      const report = JSON.parse(readFileSync(reportPath, "utf8"));
      assert.equal(report.verdict, "pass");
      assert.equal(report.task_id, TASK_ID);
      const ledgerPath = join(dir, "ledger.json");
      writeFileSync(ledgerPath, JSON.stringify(ledgerFor(dir, ppm, reportPath)));
      const checked = run([VERDICT_CHECK, "--ledger", ledgerPath]);
      assert.equal(checked.status, 0, checked.stderr);
      assert.equal(JSON.parse(checked.stdout).verdict, "pass");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("stale capture reference is rejected as NOT VERIFIED", () => {
    const dir = mkdtempSync(join(tmpdir(), "apel-visual-stale-"));
    try {
      const { ppm, ppmPath, reportPath } = buildChain(dir);
      const ledgerPath = join(dir, "ledger.json");
      writeFileSync(ledgerPath, JSON.stringify(ledgerFor(dir, ppm, reportPath)));
      const stale = new Date(NOW_MS - 48 * 3600_000);
      utimesSync(ppmPath, stale, stale);
      const checked = run([VERDICT_CHECK, "--ledger", ledgerPath]);
      assert.equal(checked.status, 1);
      const report = JSON.parse(checked.stdout);
      assert.equal(report.verdict, "NOT VERIFIED");
      assert.ok(report.reasons.includes("EVIDENCE_STALE:capture"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("tampered capture bytes fail the digest (NOT VERIFIED)", () => {
    const dir = mkdtempSync(join(tmpdir(), "apel-visual-tamper-"));
    try {
      const { ppm, ppmPath, reportPath } = buildChain(dir);
      const ledgerPath = join(dir, "ledger.json");
      writeFileSync(ledgerPath, JSON.stringify(ledgerFor(dir, ppm, reportPath)));
      const tampered = Buffer.from(ppm);
      tampered[tampered.length - 1] ^= 0xff;
      writeFileSync(ppmPath, tampered);
      const checked = run([VERDICT_CHECK, "--ledger", ledgerPath]);
      assert.equal(checked.status, 1);
      const report = JSON.parse(checked.stdout);
      assert.equal(report.verdict, "NOT VERIFIED");
      assert.ok(report.reasons.includes("EVIDENCE_HASH_MISMATCH:capture"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
