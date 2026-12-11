// Seam under test: the public artifacts of Primitive 3 (issue #12) -
// skills/apel-verdict-loop/SKILL.md and the package.json `pi` manifest.
// Structural checks only (no live loop): frontmatter parses, every
// referenced script path exists, and the loop guards from
// docs/apel/design-primitives.md Primitive 3 are present in the text.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SKILL = join(ROOT, "skills/apel-verdict-loop/SKILL.md");
const readSkill = () => readFileSync(SKILL, "utf8");

function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(m, "SKILL.md starts with a --- frontmatter block");
  const fields = {};
  for (const line of m[1].split("\n")) {
    const kv = /^([A-Za-z_-]+):\s*(.*)$/.exec(line);
    if (kv) fields[kv[1]] = kv[2].replace(/^"|"$/g, "").trim();
  }
  return fields;
}

const norm = (p) => p.replace(/^\.\//, "").replace(/\/$/, "");

describe("apel/verdict-loop structure", () => {
  test("SKILL.md frontmatter parses with name and description", () => {
    const fm = frontmatter(readSkill());
    assert.equal(fm.name, "apel-verdict-loop");
    assert.ok(fm.description?.length > 0, "description is non-empty");
  });

  test("every referenced script path exists", () => {
    const text = readSkill();
    for (const ref of ["scripts/apel/sample.mjs", "scripts/apel/grade.mjs"]) {
      assert.ok(text.includes(ref), `SKILL.md references ${ref}`);
      assert.ok(existsSync(join(ROOT, ref)), `${ref} exists in repo`);
    }
  });

  test("pi-data-search is the sole browser boundary; runtime installs forbidden", () => {
    const text = readSkill();
    assert.ok(text.includes("pi-data-search"), "names pi-data-search");
    assert.match(text, /sole browser boundary/i);
    assert.match(text, /runtime installs? (are )?forbidden/i);
    assert.match(text, /curl\|bash/);
  });

  test("ASK gate, round cap, anti-thrash and NOT VERIFIED are present", () => {
    const text = readSkill();
    assert.match(text, /ASK gate/);
    assert.match(text, /max(imum)? 3 fix rounds|3-round cap|hard cap of 3/i);
    assert.match(text, /anti-thrash/i);
    assert.match(text, /2 consecutive|2 non-improving/);
    assert.ok(text.includes("NOT VERIFIED"), "contains NOT VERIFIED");
  });

  test("fresh-context read-only judge, context pack once, binary verdict, P0-P3 ledger", () => {
    const text = readSkill();
    assert.match(text, /fresh context/i);
    assert.match(text, /read-only/i);
    assert.match(text, /context pack (built )?once/i);
    assert.match(text, /binary.*verdict|verdict artifact/i);
    assert.match(text, /P0.*P3|P0 \(blocking\)/);
    assert.match(text, /Engram/);
    assert.match(text, /\.ai\//);
  });

  test("cap and anti-thrash stops with evidence present are fail; NOT VERIFIED only for missing evidence", () => {
    const text = readSkill();
    assert.match(text, /`fail`[^\n]*3-round cap[^\n]*anti-thrash[^\n]*evidence present/);
    assert.match(text, /`NOT VERIFIED` only when[^\n]*evidence is missing/);
    assert.doesNotMatch(text, /NOT VERIFIED[^\n]*anti-thrash/);
    assert.doesNotMatch(text, /After a pass, re-run the grader/);
  });

  test("Sources section and NOTICES.md carry the Primitive 2 and 3 pins and licenses", () => {
    const text = readSkill();
    assert.match(text, /## Sources/);
    for (const pin of [
      "AgentsORG/design-engineering@a79af5c5161dfa36a5cf2ab6423528936bc76df3",
      "davidgarciagordo/design-review@1db8af8d67a7bdf65a2ca1ace39e81fe50a4409a",
      "rithvikx/design-loop@15c420009ffdc79792f0ffde3ab8c7a4aaa51e89",
    ]) {
      assert.ok(text.includes(pin), `SKILL.md Sources includes ${pin}`);
    }
    assert.match(text, /Apache-2\.0/);
    const notices = readFileSync(join(ROOT, "scripts/apel/NOTICES.md"), "utf8");
    for (const pin of [
      "AgentsORG/design-engineering@a79af5c5161dfa36a5cf2ab6423528936bc76df3",
      "davidgarciagordo/design-review@1db8af8d67a7bdf65a2ca1ace39e81fe50a4409a",
      "rithvikx/design-loop@15c420009ffdc79792f0ffde3ab8c7a4aaa51e89",
    ]) {
      assert.ok(notices.includes(pin), `NOTICES.md includes ${pin}`);
    }
    assert.match(notices, /Apache-2\.0/);
    assert.match(notices, /retain both/i);
  });

  test("package.json: pi.skills + files[] reconcile, pi.extensions and test script preserved", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    assert.deepEqual(pkg.pi?.extensions, ["./extensions/apel-lifecycle/index.js"]);
    assert.equal(pkg.scripts?.test, "node --test");
    assert.ok(Array.isArray(pkg.pi?.skills), "pi.skills is an array");
    assert.ok(
      pkg.pi.skills.map(norm).includes("skills/apel-verdict-loop"),
      `pi.skills points at the skill dir, got ${JSON.stringify(pkg.pi.skills)}`,
    );
    assert.ok(
      (pkg.files ?? []).map(norm).includes("skills/apel-verdict-loop"),
      `files[] includes the skill dir, got ${JSON.stringify(pkg.files)}`,
    );
    assert.equal(pkg.dependencies, undefined, "no new dependencies");
  });
});
