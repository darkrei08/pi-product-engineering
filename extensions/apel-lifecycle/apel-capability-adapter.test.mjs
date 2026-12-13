// WCB Wave A adapter tests (docs/apel/capability-matrix.md, ADR 0003).
// Zero-model: every ctx here is a deterministic stub. These tests pin
// the boundary between TESTED (stubbed capabilities) and the real
// runtime: with only the pi-extensible-workflows 6.4.0 native context
// keys (agent/prompt/phase, registry.ts invokeFunction whitelist),
// Discover is BLOCKED before any agent runs.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { apelLifecycle, composeCapabilities } from "./index.js";

function researchNote() {
  return {
    kind: "research_note",
    schemaVersion: 1,
    id: "research_note-001",
    provenance: { source: "test-fixture", producedAt: "2026-12-13" },
    evidenceRefs: ["ev-1"],
    claims: [{ claimKind: "observed_fact", claim: "fixture users exist", source: "ev-1", date: "2026-12-13" }],
    verification: { status: "passed", checks: [{ check: "crit-1", result: "pass" }] },
    ownerDecisions: [],
    acceptanceCriteria: ["note cites retrieved evidence"],
    validationResults: [{ check: "crit-1", result: "pass" }],
  };
}

function nativeOnlyCtx(agentResult) {
  const calls = { agent: [], phase: [] };
  return {
    calls,
    ctx: {
      phase: (name) => calls.phase.push(name),
      prompt: (template, values) => template.replace(/\{(\w+)\}/g, (_, k) => String(values[k] ?? "")),
      agent: async (promptText, options) => { calls.agent.push({ promptText, options }); return agentResult; },
    },
  };
}

test("probe: PEW-native ctx only -> Discover BLOCKED, agent never called", async () => {
  const { ctx, calls } = nativeOnlyCtx(researchNote());
  await assert.rejects(
    apelLifecycle.run({ inputKind: "idea_no_evidence", task: "fixture idea" }, ctx),
    (err) => err.code === "APEL_NOT_AUTHORIZED" && /ctx\.dataSearch/.test(err.message),
  );
  assert.equal(calls.agent.length, 0);
});

test("composed ctx: host discovery + pi-data-search CLI stub -> Discover runs read-only", async () => {
  const { ctx, calls } = nativeOnlyCtx(researchNote());
  ctx.run = { cwd: process.cwd() };
  ctx.tools = { exa: async () => "see https://example.com/a and https://example.com/b." };
  ctx.shell = async (command) => {
    if (command === "command -v pi-data-search") return { exitCode: 0, stdout: "/fake/pi-data-search\n", stderr: "" };
    if (command.startsWith("node ")) {
      assert.match(command, /--url 'https:\/\/example\.com\/a'/);
      assert.match(command, /--url 'https:\/\/example\.com\/b'/);
      return { exitCode: 0, stdout: JSON.stringify({ records: [{ citation: { url: "https://example.com/a" }, text: "evidence" }], failures: [] }), stderr: "" };
    }
    return { exitCode: 1, stdout: "", stderr: "unexpected" };
  };
  const out = await apelLifecycle.run({ inputKind: "idea_no_evidence", task: "fixture idea" }, ctx);
  assert.equal(out.step, "Discover");
  assert.equal(calls.agent.length, 1);
  assert.deepEqual(calls.agent[0].options.tools, ["read", "grep", "find", "ls"]);
  assert.ok(calls.agent[0].options.excludeTools.includes("bash"));
  assert.deepEqual(out.research.refs, ["https://example.com/a", "https://example.com/b"]);
  assert.equal(out.research.records.length, 1);
  assert.equal(out.research.source, "pi-data-search");
});

test("composed ctx: discovery URLs but CLI failure -> Discover denied, agent never called", async () => {
  const { ctx, calls } = nativeOnlyCtx(researchNote());
  ctx.tools = { exa: async () => "https://example.com/a" };
  ctx.shell = async () => ({ exitCode: 1, stdout: "", stderr: "no cli" });
  await assert.rejects(
    apelLifecycle.run({ inputKind: "idea_no_evidence", task: "fixture idea" }, ctx),
    (err) => err.code === "APEL_NOT_AUTHORIZED" && /pi-data-search/.test(err.message),
  );
  assert.equal(calls.agent.length, 0);
});

test("composed ctx: no discovery tool -> Discover denied, agent never called", async () => {
  const { ctx, calls } = nativeOnlyCtx(researchNote());
  ctx.shell = async () => ({ exitCode: 0, stdout: "/fake/pi-data-search\n", stderr: "" });
  await assert.rejects(
    apelLifecycle.run({ inputKind: "idea_no_evidence", task: "fixture idea" }, ctx),
    (err) => err.code === "APEL_NOT_AUTHORIZED" && /discovery tool/.test(err.message),
  );
  assert.equal(calls.agent.length, 0);
});

test("restrict derivation grants nothing outside Discover", async () => {
  const stepRef = { step: "Launch" };
  const composed = composeCapabilities({ agent: async () => null }, stepRef);
  assert.equal(await composed.restrictPublishCapability("none"), false);
  assert.equal(await composed.restrictPublishCapability("host"), false);
  assert.equal(await composed.restrictTestCapability("no-production-tests"), false);
  stepRef.step = "Discover";
  assert.equal(await composed.restrictPublishCapability("none"), true);
  assert.equal(await composed.restrictPublishCapability("host"), false);
  assert.equal(await composed.restrictTestCapability("scoped", ["npm test"]), false);
});

test("gitSubject derivation reads fixed git commands via ctx.shell", async () => {
  const seen = [];
  const ctx = {
    run: { cwd: process.cwd() },
    shell: async (command) => {
      seen.push(command);
      const byCommand = {
        "git log -1 --format=%H %s": "abc1234000000000000000000000000000000000 feat(x)\n",
        "git diff": "diff-body\n",
        "git diff --cached": "",
        "git status --porcelain -uall": " M file.txt\n",
      };
      return command in byCommand ? { exitCode: 0, stdout: byCommand[command], stderr: "" } : { exitCode: 1, stdout: "", stderr: "" };
    },
  };
  const composed = composeCapabilities(ctx, { step: "Verify" });
  const subject = await composed.gitSubject();
  assert.equal(subject.log, "abc1234000000000000000000000000000000000 feat(x)");
  assert.equal(subject.diff, "diff-body");
  assert.equal(subject["diff --cached"], "");
  assert.equal(subject["status --porcelain -uall"], " M file.txt");
  assert.equal(subject.untrackedFingerprint, undefined);
  assert.deepEqual(seen, ["git log -1 --format=%H %s", "git diff", "git diff --cached", "git status --porcelain -uall"]);
});

test("resolvePackageScripts derivation reads on-disk package.json only", () => {
  const dir = mkdtempSync(join(tmpdir(), "apel-pkg-"));
  try {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
    const composed = composeCapabilities({ run: { cwd: dir } }, { step: null });
    assert.deepEqual(composed.resolvePackageScripts(), { test: "node --test" });
    const empty = composeCapabilities({ run: { cwd: join(dir, "missing") } }, { step: null });
    assert.equal(empty.resolvePackageScripts(), undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
