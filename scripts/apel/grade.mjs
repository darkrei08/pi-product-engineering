#!/usr/bin/env node
// APEL Primitive 2 deterministic grader runner: named, machine-checkable
// checks over an artifact, each returning a measured value and a pass/fail
// verdict. Pattern adapted as specification from AgentsORG/
// design-engineering bench graders (MIT, pinned in
// docs/apel/design-primitives.md); no upstream code is copied here.
// Usage: node scripts/apel/grade.mjs --spec <grader.json>
//          [--artifact <artifact.json>] [--out <report.json>]
// Exit codes: 0 pass, 1 check failure, 2 usage/spec/artifact error.
// The report is written in all graded cases (pass and fail) and is
// byte-deterministic: checks sorted by id, fixed key order, no timestamps.
// Spec JSON (v1): {task_id, max_checks?, checks:[...]}; max_checks defaults
// to 12. Hard cap: 12 checks regardless of spec max_checks - a spec asking
// for a higher cap is still capped at 12 and is rejected, never graded, when
// it exceeds the effective cap. Lower custom caps still apply.
// Hidden-bar policy: grader thresholds stay out of the builder context; the
// builder receives only failing check names needed to correct (Primitive 3),
// never the threshold values to game.
// Check kinds (each {id, kind, ...}):
//   contrast      {fg|fg_ref, bg|bg_ref, min}  WCAG ratio, measured 2dp;
//                 literal "#hex" or artifact path ref per side (one each).
//   token_equals  {ref, equals}  dot path over the artifact JSON; a segment
//                 on an array selects the element whose id matches first
//                 (numeric ids included: "controls.0.hex" reads the control
//                 with id "0" wherever it sits); only when no element carries
//                 that id does a numeric segment fall back to positional
//                 indexing (so "controls.button.hex" reads sampler output).
//   present       {pattern, in}  regex must match a text file; `in` is
//                 resolved relative to the spec file's directory.
//   absent        {pattern, in}  regex must not match that file.
//   within_bounds {rect_ref, canvas_ref}  total overflow px over the
//                 canvas rect; measured === 0 passes. Rect and canvas are
//                 artifact dot-path refs: rect {x, y, w, h} integers with
//                 w, h > 0, canvas {width, height} positive integers
//                 (the sampler meta.size shape).
//   min_size      {rect_ref, min_w, min_h}  slack min(w-min_w, h-min_h);
//                 measured >= 0 passes (negative = worst shortfall).
//   no_overlap    {a_ref, b_ref}  overlap area px^2; measured === 0
//                 passes. Edge/corner touching has overlap 0.
//                 Geometry checks read rect objects from the artifact via
//                 the same dot-path/id lookup, e.g. a standalone artifact
//                 {meta: {size: {width, height}}, rects: [{id, x, y, w, h}]}.
//                 A missing/invalid rect or canvas is an artifact value
//                 failure (measured null, pass false, exit 1), not a
//                 SpecError. For present/absent, measured is the match
//                 count and threshold is 1/0.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { fail } from "./internal/text-png.mjs";

const USAGE = "usage: node scripts/apel/grade.mjs --spec <grader.json> [--artifact <artifact.json>] [--out <report.json>]";
const DEFAULT_MAX_CHECKS = 12;
const HARD_MAX_CHECKS = 12;
const KINDS = new Set(["contrast", "token_equals", "present", "absent", "within_bounds", "min_size", "no_overlap"]);
const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (!["--spec", "--artifact", "--out"].includes(flag)) {
      fail("UsageError", `unknown argument "${flag}"\n${USAGE}`);
    }
    const key = flag.slice(2);
    if (opts[key] !== undefined) fail("UsageError", `duplicate flag "${flag}"\n${USAGE}`);
    const value = argv[++i];
    if (value === undefined) fail("UsageError", `flag "${flag}" requires a value\n${USAGE}`);
    opts[key] = value;
  }
  if (!opts.spec) fail("UsageError", `--spec is required\n${USAGE}`);
  return opts;
}

function readJsonFile(path, label, name) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    fail(name, `cannot read ${label} file "${path}"`);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    fail(name, `${label} file "${path}" is not valid JSON: ${err.message}`);
  }
}

function parseHex(value) {
  if (typeof value !== "string") return null;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

function validRef(ref, checkId, field) {
  if (typeof ref !== "string" || !ref) {
    fail("SpecError", `check "${checkId}" field "${field}" must be a non-empty string path`);
  }
  for (const seg of ref.split(".")) {
    if (!seg || FORBIDDEN_SEGMENTS.has(seg)) {
      fail("SpecError", `check "${checkId}" field "${field}" has invalid path segment "${seg}"`);
    }
  }
}

function validateSpec(spec) {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    fail("SpecError", "spec must be a JSON object");
  }
  if (typeof spec.task_id !== "string" || !spec.task_id) {
    fail("SpecError", "spec requires a non-empty string task_id");
  }
  const requestedMax = spec.max_checks ?? DEFAULT_MAX_CHECKS;
  if (!Number.isInteger(requestedMax) || requestedMax <= 0) {
    fail("SpecError", `max_checks must be a positive integer, got ${JSON.stringify(spec.max_checks)}`);
  }
  // Hard cap 12 regardless of spec max_checks; lower custom caps still apply.
  const maxChecks = Math.min(requestedMax, HARD_MAX_CHECKS);
  if (!Array.isArray(spec.checks) || spec.checks.length === 0) {
    fail("SpecError", "spec requires a non-empty checks array");
  }
  if (spec.checks.length > maxChecks) {
    fail("SpecError", `checks length ${spec.checks.length} exceeds max_checks ${maxChecks} (hard cap ${HARD_MAX_CHECKS})`);
  }
  const seen = new Set();
  for (const check of spec.checks) {
    if (!check || typeof check !== "object" || typeof check.id !== "string" || !check.id) {
      fail("SpecError", "each check requires a non-empty string id");
    }
    const { id, kind } = check;
    if (seen.has(id)) fail("SpecError", `duplicate check id "${id}"`);
    seen.add(id);
    if (!KINDS.has(kind)) fail("SpecError", `check "${id}" has unknown kind "${kind}"`);
    if (kind === "contrast") {
      if (typeof check.min !== "number" || !Number.isFinite(check.min) || check.min <= 0 || check.min > 21) {
        fail("SpecError", `check "${id}" requires min as a number in (0, 21]`);
      }
      for (const side of ["fg", "bg"]) {
        const hasLiteral = check[side] !== undefined;
        const hasRef = check[`${side}_ref`] !== undefined;
        if (hasLiteral === hasRef) {
          fail("SpecError", `check "${id}" requires exactly one of "${side}" or "${side}_ref"`);
        }
        if (hasLiteral && !parseHex(check[side])) {
          fail("SpecError", `check "${id}" field "${side}" is not a valid hex color: ${JSON.stringify(check[side])}`);
        }
        if (hasRef) validRef(check[`${side}_ref`], id, `${side}_ref`);
      }
    } else if (kind === "token_equals") {
      validRef(check.ref, id, "ref");
      if (typeof check.equals !== "string" && typeof check.equals !== "number") {
        fail("SpecError", `check "${id}" requires equals as a string or number`);
      }
      if (typeof check.equals === "number" && !Number.isFinite(check.equals)) {
        fail("SpecError", `check "${id}" requires equals to be finite`);
      }
    } else if (kind === "within_bounds") {
      validRef(check.rect_ref, id, "rect_ref");
      validRef(check.canvas_ref, id, "canvas_ref");
    } else if (kind === "min_size") {
      validRef(check.rect_ref, id, "rect_ref");
      for (const field of ["min_w", "min_h"]) {
        if (!Number.isInteger(check[field]) || check[field] <= 0) {
          fail("SpecError", `check "${id}" field "${field}" must be a positive integer, got ${JSON.stringify(check[field])}`);
        }
      }
    } else if (kind === "no_overlap") {
      validRef(check.a_ref, id, "a_ref");
      validRef(check.b_ref, id, "b_ref");
      if (check.a_ref === check.b_ref) {
        fail("SpecError", `check "${id}" fields "a_ref" and "b_ref" must differ`);
      }
    } else {
      if (typeof check.pattern !== "string" || !check.pattern) {
        fail("SpecError", `check "${id}" requires a non-empty string pattern`);
      }
      try {
        new RegExp(check.pattern);
      } catch (err) {
        fail("SpecError", `check "${id}" has an invalid regex pattern: ${err.message}`);
      }
      if (typeof check.in !== "string" || !check.in) {
        fail("SpecError", `check "${id}" requires a non-empty string "in" file path`);
      }
    }
  }
  return spec;
}

function lookupPath(root, ref) {
  let cur = root;
  for (const seg of ref.split(".")) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      // Resolve by element id first, even for numeric segments: a
      // control with id "0" must mean that control wherever it sits
      // in the array, never positional index 0 (verdict-check
      // additionally refuses digit ids in credited refs).
      const byId = cur.find((el) => el && typeof el === "object" && el.id === seg);
      if (byId !== undefined) cur = byId;
      else if (/^\d+$/.test(seg)) cur = Number(seg) < cur.length ? cur[Number(seg)] : undefined;
      else cur = undefined;
    } else if (typeof cur === "object") {
      cur = Object.hasOwn(cur, seg) ? cur[seg] : undefined;
    } else {
      return undefined;
    }
  }
  return cur;
}

function luminance([r, g, b]) {
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(fgRgb, bgRgb) {
  const hi = Math.max(luminance(fgRgb), luminance(bgRgb));
  const lo = Math.min(luminance(fgRgb), luminance(bgRgb));
  return (hi + 0.05) / (lo + 0.05);
}

function resolveColor(check, side, artifact) {
  if (check[side] !== undefined) return parseHex(check[side]);
  const value = artifact === null ? undefined : lookupPath(artifact, check[`${side}_ref`]);
  return parseHex(value);
}

function rectOf(artifact, ref) {
  if (artifact === null) return null;
  const v = lookupPath(artifact, ref);
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const { x, y, w, h } = v;
  if (![x, y, w, h].every(Number.isSafeInteger) || w <= 0 || h <= 0) return null;
  return { x, y, w, h };
}

function canvasOf(artifact, ref) {
  if (artifact === null) return null;
  const v = lookupPath(artifact, ref);
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const { width, height } = v;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return null;
  return { width, height };
}

function needsArtifact(checks) {
  return checks.some(
    (c) =>
      c.kind === "token_equals" ||
      c.kind === "within_bounds" ||
      c.kind === "min_size" ||
      c.kind === "no_overlap" ||
      (c.kind === "contrast" && (c.fg_ref !== undefined || c.bg_ref !== undefined)),
  );
}

function gradeCheck(check, artifact, specDir) {
  const base = { id: check.id, kind: check.kind };
  if (check.kind === "contrast") {
    const fg = resolveColor(check, "fg", artifact);
    const bg = resolveColor(check, "bg", artifact);
    if (!fg || !bg) return { ...base, measured: null, threshold: check.min, pass: false };
    const ratio = contrastRatio(fg, bg);
    const measured = Math.round(ratio * 100) / 100;
    // Verdict is judged on the unrounded ratio (WCAG); the reported
    // measured value is the ratio rounded to 2dp for display, so a
    // passing report may show measured marginally below threshold
    // when min carries more precision than 2dp.
    return { ...base, measured, threshold: check.min, pass: ratio >= check.min };
  }
  if (check.kind === "token_equals") {
    const actual = lookupPath(artifact, check.ref);
    // Report contract is scalar measured values (verdict-check
    // enforces the same): an object/array actuality is an
    // unverifiable token, reported null/fail, never embedded.
    const scalar = actual === null || ["string", "number", "boolean"].includes(typeof actual);
    return {
      ...base,
      measured: scalar ? actual : null,
      threshold: check.equals,
      pass: scalar && actual === check.equals,
    };
  }
  if (check.kind === "within_bounds") {
    const rect = rectOf(artifact, check.rect_ref);
    const canvas = canvasOf(artifact, check.canvas_ref);
    if (!rect || !canvas) return { ...base, measured: null, threshold: 0, pass: false };
    // Sums of safe integers can still overflow safe range (x + w at
    // 2**53 rounds), letting an out-of-bounds rect slip through.
    if (!Number.isSafeInteger(rect.x + rect.w) || !Number.isSafeInteger(rect.y + rect.h)) {
      return { ...base, measured: null, threshold: 0, pass: false };
    }
    const measured =
      Math.max(0, -rect.x) +
      Math.max(0, -rect.y) +
      Math.max(0, rect.x + rect.w - canvas.width) +
      Math.max(0, rect.y + rect.h - canvas.height);
    return { ...base, measured, threshold: 0, pass: measured === 0 };
  }
  if (check.kind === "min_size") {
    const rect = rectOf(artifact, check.rect_ref);
    if (!rect) return { ...base, measured: null, threshold: 0, pass: false };
    const measured = Math.min(rect.w - check.min_w, rect.h - check.min_h);
    return { ...base, measured, threshold: 0, pass: measured >= 0 };
  }
  if (check.kind === "no_overlap") {
    const a = rectOf(artifact, check.a_ref);
    const b = rectOf(artifact, check.b_ref);
    if (!a || !b) return { ...base, measured: null, threshold: 0, pass: false };
    const overlapW = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const overlapH = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    const measured = Math.max(0, overlapW) * Math.max(0, overlapH);
    return { ...base, measured, threshold: 0, pass: measured === 0 };
  }
  // present / absent. NOTE: patterns come from the grader spec, which lives
  // outside the builder context (Primitive 2); no runtime guard needed here.
  const path = resolve(specDir, check.in);
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    fail("SpecError", `check "${check.id}" cannot read file "${check.in}" (resolved: ${path})`);
  }
  const count = [...text.matchAll(new RegExp(check.pattern, "g"))].length;
  return check.kind === "present"
    ? { ...base, measured: count, threshold: 1, pass: count >= 1 }
    : { ...base, measured: count, threshold: 0, pass: count === 0 };
}

function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const specPath = resolve(opts.spec);
    const spec = validateSpec(readJsonFile(specPath, "spec", "SpecError"));
    let artifact = null;
    let artifactSha256 = null;
    if (opts.artifact !== undefined || needsArtifact(spec.checks)) {
      if (opts.artifact === undefined) {
        fail("SpecError", "spec checks reference the artifact but --artifact was not given");
      }
      const artifactPath = resolve(opts.artifact);
      // Provenance binding: read the artifact bytes once and use that
      // single read for both the digest and the parse, so the report
      // can never name different bytes than the ones graded.
      const artifactBytes = readFileSync(artifactPath);
      artifactSha256 = "sha256:" + createHash("sha256").update(artifactBytes).digest("hex");
      try {
        artifact = JSON.parse(artifactBytes.toString("utf8"));
      } catch (err) {
        fail("ArtifactError", `artifact file "${artifactPath}" is not valid JSON: ${err.message}`);
      }
    }
    const specDir = dirname(specPath);
    const checks = spec.checks
      .map((c) => gradeCheck(c, artifact, specDir))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const verdict = checks.every((c) => c.pass) ? "pass" : "fail";
    const text = JSON.stringify({ task_id: spec.task_id, verdict, artifact_sha256: artifactSha256, checks }, null, 2) + "\n";
    if (opts.out !== undefined) {
      try {
        writeFileSync(resolve(opts.out), text);
      } catch {
        fail("OutputError", `cannot write report file "${opts.out}"`);
      }
    } else {
      process.stdout.write(text);
    }
    process.exitCode = verdict === "pass" ? 0 : 1;
  } catch (err) {
    console.error(`apel/grade: ${err.message}`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
