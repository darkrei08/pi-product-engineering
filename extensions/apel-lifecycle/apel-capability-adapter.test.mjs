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
    evidenceRefs: ["https://example.com/a"],
    claims: [{ claimKind: "observed_fact", claim: "fixture users exist", source: "https://example.com/a", date: "2026-12-13" }],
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
  assert.deepEqual(out.research.refs, ["https://example.com/a"]);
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

test("canonical research_search: records consumed directly, shell untouched", async () => {
  const { ctx, calls } = nativeOnlyCtx(researchNote());
  let shellCalls = 0;
  ctx.shell = async () => { shellCalls++; return { exitCode: 1, stdout: "", stderr: "must not be used" }; };
  ctx.tools = {
    research_search: async (args) => {
      assert.equal(args.query, "fixture idea");
      assert.equal(args.maxCandidates, 5);
      return { content: [{ type: "text", text: JSON.stringify({ status: "ok", records: [{ citation: { url: "https://example.com/a" }, text: "evidence" }, { citation: { url: "javascript:alert(1)" }, text: "bad" }], failures: [], discovery: { provider: "donsetch" } }) }], details: { records: 1 } };
    },
  };
  const out = await apelLifecycle.run({ inputKind: "idea_no_evidence", task: "fixture idea" }, ctx);
  assert.equal(out.step, "Discover");
  assert.equal(out.research.source, "pi-data-search:research_search");
  assert.equal(out.research.provider, "donsetch");
  assert.deepEqual(out.research.refs, ["https://example.com/a"]);
  assert.equal(out.research.records.length, 1);
  assert.equal(shellCalls, 0);
  assert.equal(calls.agent.length, 1);
  assert.deepEqual(calls.agent[0].options.tools, ["read", "grep", "find", "ls"]);
});

test("canonical research_search negatives: empty, invalid, credential-bearing records denied", async () => {
  const cases = [
    [{ content: [{ type: "text", text: JSON.stringify({ status: "failed", code: "NO_SEARCH_PROVIDER", records: [], failures: [] }) }] }],
    ["not json at all"],
    [{ content: [{ type: "text", text: JSON.stringify({ status: "ok", records: [{ citation: { url: "https://user:pass@example.com/a" } }] }) }] }],
    [{ content: [{ type: "text", text: JSON.stringify({ status: "ok", records: [{ citation: { url: "file:///etc/passwd" } }] }) }] }],
  ];
  for (const [raw] of cases) {
    const { ctx, calls } = nativeOnlyCtx(researchNote());
    ctx.tools = { research_search: async () => raw };
    await assert.rejects(
      apelLifecycle.run({ inputKind: "idea_no_evidence", task: "fixture idea" }, ctx),
      (err) => err.code === "APEL_NOT_AUTHORIZED" && /research_search/.test(err.message),
    );
    assert.equal(calls.agent.length, 0);
  }
});

test("agent.create is narrowed like agent() on Discover (no create bypass)", async () => {
  const created = [];
  const ctx = {
    agent: Object.assign(async () => null, { create: (opts) => { created.push(opts); return { name: opts.name }; } }),
  };
  const composed = composeCapabilities(ctx, { step: "Discover" });
  // Intersection, not replacement: a caller ceiling of [bash, read]
  // narrows to [read]; the fixed allowlist never widens it back.
  composed.agent.create({ name: "apel-Discover", tools: ["bash", "read"] });
  assert.deepEqual(created[0].tools, ["read"]);
  assert.ok(created[0].excludeTools.includes("bash"));
  // A stricter/empty caller ceiling stays empty; caller exclusions survive.
  composed.agent.create({ name: "apel-Discover-2", tools: [], excludeTools: ["grep", "research_search"] });
  assert.deepEqual(created[1].tools, []);
  assert.ok(created[1].excludeTools.includes("grep"));
  assert.ok(created[1].excludeTools.includes("research_search"));
  assert.ok(created[1].excludeTools.includes("write"));
  // No caller ceiling: the Discover allowlist applies in full.
  composed.agent.create({ name: "apel-Discover-3" });
  assert.deepEqual(created[2].tools, ["read", "grep", "find", "ls"]);
});

function canonicalCtx(agentResult) {
  const { ctx, calls } = nativeOnlyCtx(agentResult);
  ctx.tools = {
    research_search: async () => ({ content: [{ type: "text", text: JSON.stringify({ status: "ok", records: [{ citation: { url: "https://example.com/a" }, text: "evidence" }], failures: [], discovery: { provider: "donsetch" } }) }], details: { records: 1 } }),
  };
  return { ctx, calls };
}

test("research_note negatives: invalid claims and foreign evidence refs denied", async () => {
  const badNotes = [
    { ...researchNote(), claims: [] },
    { ...researchNote(), claims: [{ claimKind: "made_up_kind", claim: "x", source: "https://example.com/a", date: "2026-12-13" }] },
    { ...researchNote(), claims: [{ claimKind: "observed_fact", claim: "x", source: "https://example.com/a" }] },
    { ...researchNote(), claims: [{ claimKind: "observed_fact", claim: "x", source: "https://example.com/a", date: "not-a-date" }] },
    { ...researchNote(), evidenceRefs: ["https://foreign.example/b"] },
    { ...researchNote(), claims: [{ claimKind: "observed_fact", claim: "x", source: "https://foreign.example/b", date: "2026-12-13" }] },
  ];
  for (const note of badNotes) {
    const { ctx } = canonicalCtx(note);
    await assert.rejects(
      apelLifecycle.run({ inputKind: "idea_no_evidence", task: "fixture idea" }, ctx),
      (err) => err.code === "APEL_INVALID_ARTIFACT",
    );
  }
  // Prose output (non-object) is denied the same way.
  const { ctx } = canonicalCtx("Here is my research summary in prose...");
  await assert.rejects(
    apelLifecycle.run({ inputKind: "idea_no_evidence", task: "fixture idea" }, ctx),
    (err) => err.code === "APEL_INVALID_ARTIFACT",
  );
});

test("malformed agent options fail closed instead of silently defaulting", async () => {
  const ctx = { agent: Object.assign(async () => null, { create: () => ({}) }) };
  const composed = composeCapabilities(ctx, { step: "Discover" });
  await assert.rejects(composed.agent("p", { tools: "bash" }), (e) => e.code === "APEL_INVALID_OPTIONS");
  await assert.rejects(composed.agent("p", { tools: null }), (e) => e.code === "APEL_INVALID_OPTIONS");
  await assert.rejects(composed.agent("p", { excludeTools: "write" }), (e) => e.code === "APEL_INVALID_OPTIONS");
  assert.throws(() => composed.agent.create({ tools: 42 }), (e) => e.code === "APEL_INVALID_OPTIONS");
  // Undefined stays the documented default; empty stays empty.
  const seen = [];
  const ctx2 = { agent: Object.assign(async (t, o) => { seen.push(o); return null; }, { create: (o) => { seen.push(o); return {}; } }) };
  const c2 = composeCapabilities(ctx2, { step: "Discover" });
  await c2.agent("p", {});
  assert.deepEqual(seen[0].tools, ["read", "grep", "find", "ls"]);
  await c2.agent("p", { tools: [] });
  assert.deepEqual(seen[1].tools, []);
});

test("research_note semantics: inference must cite evidence or claims; assumption-only note is not evidence-backed", async () => {
  const base = researchNote();
  const rejects = [
    // inference without any evidence reference
    { ...base, claims: [{ claimKind: "agent_inference", claim: "users likely churn", reasoning: "pattern observed", source: "https://example.com/a" }] },
    // inference citing a claim source that is not a retrieved ref
    { ...base, claims: [{ claimKind: "agent_inference", claim: "users likely churn", reasoning: "pattern", source: "https://foreign.example/b" }] },
    // provenance-only claim escaping ref matching
    { ...base, claims: [{ claimKind: "agent_inference", claim: "x", reasoning: "r", provenance: "model memory" }] },
    // assumption-only note (no observed facts) must not pass as verified research
    { ...base, claims: [{ claimKind: "unsupported_assumption", claim: "maybe users exist", label: "unsupported assumption", source: "https://example.com/a" }] },
  ];
  for (const note of rejects) {
    const { ctx } = canonicalCtx(note);
    await assert.rejects(
      apelLifecycle.run({ inputKind: "idea_no_evidence", task: "fixture idea" }, ctx),
      (err) => err.code === "APEL_INVALID_ARTIFACT",
    );
  }
  // Inference grounded in a retrieved ref passes alongside an observed fact.
  const ok = { ...base, claims: [
    { claimKind: "observed_fact", claim: "fixture users exist", source: "https://example.com/a", date: "2026-12-13" },
    { claimKind: "agent_inference", claim: "users likely return", reasoning: "repeat visits in evidence", source: "https://example.com/a" },
  ] };
  const { ctx } = canonicalCtx(ok);
  const out = await apelLifecycle.run({ inputKind: "idea_no_evidence", task: "fixture idea" }, ctx);
  assert.equal(out.step, "Discover");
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
