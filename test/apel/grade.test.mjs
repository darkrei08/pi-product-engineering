// Seam under test: the CLI `node scripts/apel/grade.mjs --spec <grader.json>
// --artifact <artifact.json> --out <report.json>` writes a deterministic
// report and exits 0 (pass) / 1 (fail) / 2 (usage or spec error). Fixtures
// are committed JSON/text under test/apel/fixtures/; the pass/fail pair is
// the seeded-defect gate from docs/apel/design-primitives.md Primitive 2:
// the fail fixture must fail exactly contrast/button (2.54 < 4.5) and
// absent/no-scale-zero, and pass the rest.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const GRADER = fileURLToPath(new URL("../../scripts/apel/grade.mjs", import.meta.url));
const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));

function run(args) {
  const r = spawnSync(process.execPath, [GRADER, ...args]);
  return { status: r.status, stdout: r.stdout.toString("utf8"), stderr: r.stderr.toString("utf8") };
}

function runFixture(name) {
  const dir = mkdtempSync(join(tmpdir(), "apel-grade-"));
  try {
    const out = join(dir, "report.json");
    const r = run([
      "--spec", join(FIXTURES, `grader.${name}.json`),
      "--artifact", join(FIXTURES, `artifact.${name}.json`),
      "--out", out,
    ]);
    const reportBytes = existsSync(out) ? readFileSync(out) : null;
    return {
      ...r,
      report: reportBytes ? JSON.parse(reportBytes.toString("utf8")) : null,
      reportBytes,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runTempSpec(specText, artifact = { controls: [] }) {
  const dir = mkdtempSync(join(tmpdir(), "apel-grade-"));
  try {
    const specPath = join(dir, "grader.json");
    const artifactPath = join(dir, "artifact.json");
    const out = join(dir, "report.json");
    writeFileSync(specPath, specText);
    writeFileSync(artifactPath, JSON.stringify(artifact));
    const r = run(["--spec", specPath, "--artifact", artifactPath, "--out", out]);
    return {
      ...r,
      report: existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : null,
      reportWritten: existsSync(out),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const byId = (report, id) => report.checks.find((c) => c.id === id);
const failedIds = (report) => report.checks.filter((c) => !c.pass).map((c) => c.id);

describe("apel/grade", () => {
  test("pass fixture: exit 0, verdict pass, measured contrast 5.17, all checks pass", () => {
    const r = runFixture("pass");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.report.task_id, "apel/button-fixture");
    assert.equal(r.report.verdict, "pass");
    assert.deepEqual(Object.keys(r.report), ["task_id", "verdict", "artifact_sha256", "checks"]);
    assert.deepEqual(
      r.report.checks.map((c) => c.id),
      ["absent/no-scale-zero", "contrast/button", "present/oklch", "token/input-hex"],
    );
    for (const check of r.report.checks) {
      assert.deepEqual(Object.keys(check), ["id", "kind", "measured", "threshold", "pass"]);
      assert.equal(check.pass, true, check.id);
    }
    const contrast = byId(r.report, "contrast/button");
    assert.equal(contrast.measured, 5.17);
    assert.equal(contrast.threshold, 4.5);
    const token = byId(r.report, "token/input-hex");
    assert.equal(token.measured, "#FFFFFF");
    assert.equal(token.threshold, "#FFFFFF");
    assert.equal(byId(r.report, "present/oklch").measured, 1);
    assert.equal(byId(r.report, "present/oklch").threshold, 1);
    assert.equal(byId(r.report, "absent/no-scale-zero").measured, 0);
    assert.equal(byId(r.report, "absent/no-scale-zero").threshold, 0);
  });

  test("seeded-defect fixture: exit 1, fails exactly contrast/button and absent/no-scale-zero", () => {
    const r = runFixture("fail");
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.report.verdict, "fail");
    assert.deepEqual(failedIds(r.report), ["absent/no-scale-zero", "contrast/button"]);
    assert.equal(byId(r.report, "contrast/button").measured, 2.54);
    assert.equal(byId(r.report, "token/input-hex").pass, true);
    assert.equal(byId(r.report, "present/oklch").pass, true);
  });

  test("determinism: two runs on the pass fixture produce byte-identical reports", () => {
    const a = runFixture("pass");
    const b = runFixture("pass");
    assert.equal(a.status, 0, a.stderr);
    assert.equal(b.status, 0, b.stderr);
    assert.ok(a.reportBytes.equals(b.reportBytes));
    assert.deepEqual(Object.keys(a.report), ["task_id", "verdict", "artifact_sha256", "checks"]);
  });

  test("spec with 13 checks exceeds the cap of 12: exit 2 with a named error, no report", () => {
    const checks = Array.from({ length: 13 }, (_, i) => ({
      id: `token/c${i}`, kind: "token_equals", ref: "controls.button.hex", equals: "#2563EB",
    }));
    const r = runTempSpec(JSON.stringify({ task_id: "apel/cap", max_checks: 12, checks }));
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /SpecError/);
    assert.match(r.stderr, /max_checks/);
    assert.equal(r.reportWritten, false);
  });

  test("hard cap 12 regardless of spec max_checks: 13 checks with max_checks 13 exit 2 SpecError", () => {
    const checks = Array.from({ length: 13 }, (_, i) => ({
      id: `token/c${i}`, kind: "token_equals", ref: "controls.button.hex", equals: "#2563EB",
    }));
    const r = runTempSpec(JSON.stringify({ task_id: "apel/hard-cap", max_checks: 13, checks }));
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /SpecError/);
    assert.match(r.stderr, /max_checks/);
    assert.equal(r.reportWritten, false);
  });

  test("lower custom cap still works: 2 checks with max_checks 2 grade, 3 checks exit 2", () => {
    const mk = (n) => Array.from({ length: n }, (_, i) => ({
      id: `token/c${i}`, kind: "token_equals", ref: "controls.button.hex", equals: "#2563EB",
    }));
    const artifact = { controls: [{ id: "button", hex: "#2563EB" }] };
    const ok = runTempSpec(JSON.stringify({ task_id: "apel/lower-cap", max_checks: 2, checks: mk(2) }), artifact);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(ok.report.verdict, "pass");
    const over = runTempSpec(JSON.stringify({ task_id: "apel/lower-cap", max_checks: 2, checks: mk(3) }), artifact);
    assert.equal(over.status, 2, over.stderr);
    assert.match(over.stderr, /SpecError/);
    assert.match(over.stderr, /max_checks/);
  });

  test("malformed spec JSON: exit 2 with a named error", () => {
    const r = runTempSpec("{ not json");
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /SpecError/);
    assert.equal(r.reportWritten, false);
  });

  test("unknown check kind and duplicate check ids: exit 2 with a named error", () => {
    const unknown = runTempSpec(JSON.stringify({
      task_id: "apel/bad-kind",
      checks: [{ id: "judge/vibes", kind: "llm_judge" }],
    }));
    assert.equal(unknown.status, 2, unknown.stderr);
    assert.match(unknown.stderr, /SpecError/);

    const dup = runTempSpec(JSON.stringify({
      task_id: "apel/dup",
      checks: [
        { id: "token/a", kind: "token_equals", ref: "x", equals: 1 },
        { id: "token/a", kind: "token_equals", ref: "x", equals: 1 },
      ],
    }));
    assert.equal(dup.status, 2, dup.stderr);
    assert.match(dup.stderr, /SpecError/);
  });

  test("missing --spec flag: exit 2 usage error", () => {
    const r = run(["--artifact", join(FIXTURES, "artifact.pass.json")]);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /UsageError/);
  });

  test("token_equals on a missing artifact path fails the check (measured null), exit 1", () => {
    const r = runTempSpec(JSON.stringify({
      task_id: "apel/missing-token",
      checks: [{ id: "token/button-hex", kind: "token_equals", ref: "controls.button.hex", equals: "#2563EB" }],
    }));
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.report.verdict, "fail");
    const check = byId(r.report, "token/button-hex");
    assert.equal(check.measured, null);
    assert.equal(check.threshold, "#2563EB");
    assert.equal(check.pass, false);
  });

  test("literal contrast check needs no artifact colors: #2563EB on #FFFFFF measures 5.17, exit 0", () => {
    const r = runTempSpec(JSON.stringify({
      task_id: "apel/literal-contrast",
      checks: [{ id: "contrast/literal", kind: "contrast", fg: "#2563EB", bg: "#FFFFFF", min: 4.5 }],
    }));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(byId(r.report, "contrast/literal").measured, 5.17);
    assert.equal(byId(r.report, "contrast/literal").pass, true);
  });

  test("contrast verdict uses the unrounded ratio, reports rounded: #767676 on #FFFFFF ratio 4.5422 rounds 4.54 and passes min 4.541", () => {
    const r = runTempSpec(JSON.stringify({
      task_id: "apel/contrast-boundary",
      checks: [{ id: "contrast/boundary", kind: "contrast", fg: "#767676", bg: "#FFFFFF", min: 4.541 }],
    }));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(byId(r.report, "contrast/boundary").measured, 4.54);
    assert.equal(byId(r.report, "contrast/boundary").pass, true);
    assert.equal(r.report.verdict, "pass");
  });

  test("geometry pass fixture: exit 0, bounds 0, slack 4/4, overlap 0", () => {
    const r = runFixture("geometry-pass");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.report.task_id, "apel/geometry-fixture");
    assert.equal(r.report.verdict, "pass");
    assert.deepEqual(Object.keys(r.report), ["task_id", "verdict", "artifact_sha256", "checks"]);
    assert.deepEqual(
      r.report.checks.map((c) => c.id),
      ["geometry/button-bounds", "geometry/button-input-overlap", "geometry/button-min", "geometry/card-bounds", "geometry/input-min"],
    );
    for (const check of r.report.checks) {
      assert.deepEqual(Object.keys(check), ["id", "kind", "measured", "threshold", "pass"]);
      assert.equal(check.pass, true, check.id);
      assert.equal(check.threshold, 0, check.id);
    }
    assert.equal(byId(r.report, "geometry/button-bounds").measured, 0);
    assert.equal(byId(r.report, "geometry/card-bounds").measured, 0);
    assert.equal(byId(r.report, "geometry/button-min").measured, 4);
    assert.equal(byId(r.report, "geometry/input-min").measured, 4);
    assert.equal(byId(r.report, "geometry/button-input-overlap").measured, 0);
  });

  test("geometry fail fixture: exit 1, fails exactly bounds/overlap/input-min with 18/200/-6", () => {
    const r = runFixture("geometry-fail");
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.report.verdict, "fail");
    assert.deepEqual(failedIds(r.report), [
      "geometry/button-bounds",
      "geometry/button-input-overlap",
      "geometry/input-min",
    ]);
    assert.equal(byId(r.report, "geometry/button-bounds").measured, 18);
    assert.equal(byId(r.report, "geometry/button-input-overlap").measured, 200);
    assert.equal(byId(r.report, "geometry/input-min").measured, -6);
    assert.equal(byId(r.report, "geometry/card-bounds").pass, true);
    assert.equal(byId(r.report, "geometry/button-min").pass, true);
  });

  test("geometry determinism: two geometry-pass runs byte-identical", () => {
    const a = runFixture("geometry-pass");
    const b = runFixture("geometry-pass");
    assert.equal(a.status, 0, a.stderr);
    assert.equal(b.status, 0, b.stderr);
    assert.ok(a.reportBytes.equals(b.reportBytes));
  });

  test("missing rect: measured null, threshold 0, pass false, exit 1 (report written)", () => {
    const r = runTempSpec(JSON.stringify({
      task_id: "apel/geometry-missing",
      checks: [{ id: "geometry/ghost", kind: "within_bounds", rect_ref: "rects.ghost", canvas_ref: "meta.size" }],
    }), { meta: { size: { width: 100, height: 80 } }, rects: [] });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.reportWritten, true);
    const check = byId(r.report, "geometry/ghost");
    assert.equal(check.measured, null);
    assert.equal(check.threshold, 0);
    assert.equal(check.pass, false);
  });

  test("invalid rect values (w 0, non-integer x, canvas missing width): measured null, exit 1", () => {
    const cases = [
      {
        spec: { id: "geometry/bad-w", kind: "min_size", rect_ref: "rects.button", min_w: 10, min_h: 10 },
        artifact: { rects: [{ id: "button", x: 0, y: 0, w: 0, h: 10 }] },
      },
      {
        spec: { id: "geometry/bad-x", kind: "within_bounds", rect_ref: "rects.button", canvas_ref: "meta.size" },
        artifact: { meta: { size: { width: 100, height: 80 } }, rects: [{ id: "button", x: 1.5, y: 0, w: 10, h: 10 }] },
      },
      {
        spec: { id: "geometry/bad-canvas", kind: "within_bounds", rect_ref: "rects.button", canvas_ref: "meta.size" },
        artifact: { meta: { size: { height: 80 } }, rects: [{ id: "button", x: 0, y: 0, w: 10, h: 10 }] },
      },
    ];
    for (const c of cases) {
      const r = runTempSpec(JSON.stringify({ task_id: "apel/geometry-invalid", checks: [c.spec] }), c.artifact);
      assert.equal(r.status, 1, r.stderr);
      const check = byId(r.report, c.spec.id);
      assert.equal(check.measured, null, c.spec.id);
      assert.equal(check.threshold, 0, c.spec.id);
      assert.equal(check.pass, false, c.spec.id);
    }
  });

  test("geometry spec errors: exit 2 SpecError, no report", () => {
    const specs = [
      { id: "geometry/missing-min-w", kind: "min_size", rect_ref: "rects.button", min_h: 10 },
      { id: "geometry/zero-min-w", kind: "min_size", rect_ref: "rects.button", min_w: 0, min_h: 10 },
      { id: "geometry/missing-canvas", kind: "within_bounds", rect_ref: "rects.button" },
      { id: "geometry/same-ref", kind: "no_overlap", a_ref: "rects.button", b_ref: "rects.button" },
    ];
    for (const check of specs) {
      const r = runTempSpec(JSON.stringify({ task_id: "apel/geometry-spec-error", checks: [check] }), {
        meta: { size: { width: 100, height: 80 } },
        rects: [{ id: "button", x: 0, y: 0, w: 10, h: 10 }],
      });
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, /SpecError/);
      assert.equal(r.reportWritten, false);
    }
  });

  test("geometry spec without --artifact: exit 2, references the artifact", () => {
    const dir = mkdtempSync(join(tmpdir(), "apel-grade-"));
    try {
      const specPath = join(dir, "grader.json");
      writeFileSync(specPath, JSON.stringify({
        task_id: "apel/geometry-no-artifact",
        checks: [{ id: "geometry/button-min", kind: "min_size", rect_ref: "rects.button", min_w: 10, min_h: 10 }],
      }));
      const r = run(["--spec", specPath]);
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, /spec checks reference the artifact/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("edge semantics: touching rects overlap 0 pass, negative x bounds measured 5 fail", () => {
    const r = runTempSpec(JSON.stringify({
      task_id: "apel/geometry-edges",
      checks: [
        { id: "geometry/touch-overlap", kind: "no_overlap", a_ref: "rects.a", b_ref: "rects.b" },
        { id: "geometry/neg-bounds", kind: "within_bounds", rect_ref: "rects.a", canvas_ref: "meta.size" },
      ],
    }), {
      meta: { size: { width: 100, height: 80 } },
      rects: [
        { id: "a", x: -5, y: 0, w: 15, h: 10 },
        { id: "b", x: 10, y: 0, w: 10, h: 10 },
      ],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.deepEqual(failedIds(r.report), ["geometry/neg-bounds"]);
    assert.equal(byId(r.report, "geometry/touch-overlap").measured, 0);
    assert.equal(byId(r.report, "geometry/touch-overlap").pass, true);
    assert.equal(byId(r.report, "geometry/neg-bounds").measured, 5);
  });

  test("cap: 13 checks including a geometry kind exit 2", () => {
    const checks = Array.from({ length: 12 }, (_, i) => ({
      id: `token/c${i}`, kind: "token_equals", ref: "controls.button.hex", equals: "#2563EB",
    }));
    checks.push({ id: "geometry/button-min", kind: "min_size", rect_ref: "rects.button", min_w: 10, min_h: 10 });
    const r = runTempSpec(JSON.stringify({ task_id: "apel/geometry-cap", checks }), {
      controls: [{ id: "button", hex: "#2563EB" }],
      rects: [{ id: "button", x: 0, y: 0, w: 48, h: 20 }],
    });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /SpecError/);
    assert.match(r.stderr, /max_checks/);
    assert.equal(r.reportWritten, false);
  });
});
