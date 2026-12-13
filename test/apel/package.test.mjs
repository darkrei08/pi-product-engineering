// R3-01 (#22): the published tarball must carry every runtime the
// installed skill and extension invoke. `files[]` is the contract;
// this test pins it so a future manifest edit cannot silently drop
// scripts/apel again (the pre-R3 tarball shipped 11 files without them).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

const REQUIRED = [
  "scripts/apel/sample.mjs",
  "scripts/apel/grade.mjs",
  "scripts/apel/internal/text-png.mjs",
  "scripts/apel/NOTICES.md",
  "LICENSE",
  "docs/apel/lifecycle-contracts.md",
  "skills/apel-verdict-loop/SKILL.md",
  "extensions/apel-lifecycle/index.js",
];

const covered = (path) =>
  pkg.files.some((entry) => path === entry || path.startsWith(`${entry}/`));

test("package.json files[] covers every runtime/docs path the install needs", () => {
  for (const path of REQUIRED) {
    assert.ok(existsSync(join(ROOT, path)), `${path} exists in repo`);
    assert.ok(covered(path), `${path} is covered by files[]`);
  }
});

test("publish workflow gates on tests, smoke, and fail-closed integrity", () => {
  const yml = readFileSync(join(ROOT, ".github/workflows/publish.yml"), "utf8");
  assert.match(yml, /Run deterministic tests/);
  assert.match(yml, /npm test/);
  assert.match(yml, /scripts\/package-smoke\.mjs/);
  assert.match(yml, /\.dist\.shasum/);
  assert.match(yml, /already published with different contents/);
  assert.doesNotMatch(yml, /No test suite exists yet/);
  assert.doesNotMatch(yml, /npm pack --dry-run/);
});

test("skill script references resolve package-relative, never CWD-relative", () => {
  const skill = readFileSync(join(ROOT, "skills/apel-verdict-loop/SKILL.md"), "utf8");
  assert.match(skill, /relative to the pi-product-engineering package\s+root/);
  for (const ref of ["scripts/apel/sample.mjs", "scripts/apel/grade.mjs"]) {
    assert.ok(skill.includes(ref), `skill references ${ref}`);
    assert.ok(covered(ref), `${ref} ships in the tarball`);
  }
});
