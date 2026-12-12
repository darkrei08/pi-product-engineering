import assert from "node:assert/strict";
import test from "node:test";
import {
  beginWorkflowExtensionLoading,
  registeredWorkflowFunctions,
  resetWorkflowRegistry,
  workflowCatalog,
} from "pi-extensible-workflows";
import extension, { authorizeApel, routeApel } from "./index.js";
// Test host supplies script resolution via the trusted route context,
// exactly as ctx.resolvePackageScripts does in run().
const routeTrusted = (input) => routeApel(input, { packageScripts: { test: "node --test" } });

// R3-03 (#24): routing is pure; authorization is a separate typed gate.
// Free-text priorArtifact never routes or authorizes (legacy display only).

function stageFields(kind) {
  if (kind === "plan") return { sectionOrder: ["assumptions", "work breakdown", "done-when", "production tests approval"], assumptions: ["assumption-one"], builderHours: 2, touchesProduction: false, workBreakdown: [{ part: "part-one", hours: 2, tests: "npm test", acceptanceCriteria: ["when npm test runs, the test process exits with code 0"] }], dependencyOrder: ["part-one"], files: ["src-a.js"], tests: [{ command: "npm test", environment: "local" }], phases: [{ doneWhen: "when npm test runs, the test process exits with code 0", acceptanceCriteria: ["when npm test runs, the test process exits with code 0"] }] };
  if (kind === "review_record") return { subject: { log: "abc1234000000000000000000000000000000000 feat", diff: "", "diff --cached": "", "status --porcelain -uall": "" }, brief: { subject: "abc1234000000000000000000000000000000000 feat", claimedOutcome: "ships gate", constraints: "no publish", knownRisks: "none", antiSteering: "find what is wrong; do not validate the author framing" }, stoppingRule: "zero INTRODUCED findings above Low, and zero High/Critical of any age", q0: "operator cannot authorize Launch", round: 1, findings: [{ origin: "INTRODUCED", severity: "Low", q0Impact: "operator cannot tell review passed" }], gga: { status: "PASSED", provider: "cliproxyapi/gpt-6-sol", runner: "gga-pi", finishedAt: "2026-12-11T00:00:00Z", commit: "abc1234000000000000000000000000000000000", subjectCommit: "abc1234000000000000000000000000000000000", outputDigest: "sha256:" + "a".repeat(64) } };
  if (kind === "research_note") return { claims: [{ claimKind: "observed_fact", claim: "users completed checkout in beta", source: "ev-1", date: "2026-12-11" }] };
  if (kind === "proposal") return { requirementsProvenance: { seen: ["req-seen-1"], asked: [], assumed: [] }, claims: [{ claimKind: "observed_fact", claim: "users completed checkout in beta", source: "ev-1", date: "2026-12-11" }], alternatives: [{ name: "do nothing", rankingEvidence: "would rank higher if users ask for it" }, { name: "build it", rankingEvidence: "would drop if ev-1 fails" }], feasibility: "feasible", weakestAssumption: { name: "users want it", experiment: "landing test", testBy: "2026-12-20" } };
  if (kind === "jobs_map") return { jobs: [{ job: "onboard", screen: "s1", question: "q1", primaryAction: "start" }], screens: [{ name: "s1", jobs: ["onboard"] }] };
  if (kind === "release_record") return { version: "v0.1.3", manifestPath: "package.json", manifestVersion: "0.1.3", reviewedCommit: "abc1234000000000000000000000000000000000", releaseChecks: [{ check: "npm test", result: "pass", evidenceRef: "ev-ci-1", exitCode: 0, command: "npm test" }], hypothesisIds: ["h1"], recommendationId: "rec-1", omittedSuites: [], previewMessage: "preview: all suites ran", goMessage: "go: all suites ran", usageEvidence: [{ date: "2026-12-12", evidenceRef: "ev-usage-1", note: "usage data after release" }] };
  if (kind === "observations") return { hypothesisIds: ["h1"], observations: [{ hypothesisId: "h1", date: "2026-12-11", status: "supported", observation: "users completed checkout in beta" }], supersededRecommendation: "rec-1", replacementRecommendation: "rec-2", priorRecommendationRetired: true, releaseProof: { version: "v0.1.3", reviewedCommit: "abc1234000000000000000000000000000000000", digest: "sha256:" + "b".repeat(64) } };
  return {};
}

function typed(kind, extra = {}) {
  return {
    kind,
    schemaVersion: 1,
    id: `${kind}-001`,
    provenance: { source: "test-fixture", commit: "abc123", producedAt: "2026-12-11" },
    evidenceRefs: ["ev-1"],
    verification: { status: "passed", checks: [{ check: "crit-1", result: "pass" }] },
    ownerDecisions: ["Discover","Define","Design","Build","Verify","Launch","Learn"].map((s)=>({ decision: "enter " + s, by: "owner", date: "2026-12-11", effect: "authorize", authorizesStep: s })),
    acceptanceCriteria: ["when npm test runs, the test process exits with code 0"],
    validationResults: [{ check: "crit-1", result: "pass" }],
    ...stageFields(kind),
    ...(kind === "release_record" ? { evidenceRefs: ["ev-1", "built-from-abc1234000000000000000000000000000000000-" + "b".repeat(12)], artifactProof: { reviewedCommit: "abc1234000000000000000000000000000000000", digest: "sha256:" + "b".repeat(64) } } : {}),
    ...(kind === "review_record" ? { evidenceRefs: ["ev-1", "gga-abc1234000000000000000000000000000000000-" + "a".repeat(12)] } : {}),
    ...extra,
  };
}

const ROWS_TYPED = [
  ["evidence_no_commit", "research_note", "Define", "Proposal"],
  ["proposal_accepted", "proposal", "Design", "Jobs map + screens"],
  ["design_accepted", "jobs_map", "Build", "Plan"],
  ["build_candidate", "plan", "Verify", "Review record"],
  ["review_passed", "review_record", "Launch", "Release record"],
  ["released_with_data", "release_record", "Learn", "Dated observations under hypothesis IDs; superseded recommendation"],
];

test("routeApel: natural step only with a typed artifact authorizing it; else earliest enterable (Discover floor)", () => {
  assert.deepEqual(routeTrusted({ inputKind: "idea_no_evidence" }), { step: "Discover", artifact: "Research note", skipped: [] });
  for (const [inputKind, kind, step, artifact] of ROWS_TYPED) {
    assert.deepEqual(routeTrusted({ inputKind, artifact: typed(kind) }), { step, artifact, skipped: [] }, inputKind);
    // No typed artifact -> cannot enter beyond Discover (missing prerequisite).
    assert.deepEqual(routeTrusted({ inputKind }), { step: "Discover", artifact: "Research note", skipped: [] }, `${inputKind} without artifact`);
  }
});

test("routeApel resolves unknown or missing input to the earliest step", () => {
  const earliest = { step: "Discover", artifact: "Research note", skipped: [] };
  assert.deepEqual(routeTrusted({ inputKind: "not_a_kind" }), earliest);
  for (const inputKind of ["toString", "constructor", "__proto__"]) {
    assert.deepEqual(routeTrusted({ inputKind }), earliest, inputKind);
  }
  assert.deepEqual(routeTrusted({}), earliest);
  assert.deepEqual(routeApel(null), earliest);
  assert.deepEqual(routeApel(undefined), earliest);
});

test("routeApel: no inputKind derives the fed step from a valid typed artifact", () => {
  assert.deepEqual(routeTrusted({ artifact: typed("review_record") }), { step: "Launch", artifact: "Release record", skipped: [] });
  assert.deepEqual(routeTrusted({ artifact: typed("proposal") }), { step: "Design", artifact: "Jobs map + screens", skipped: [] });
});

test("routeApel: free-text priorArtifact never authorizes Launch (substring forgery denied)", () => {
  for (const text of ["Review record", "my review record file", "REVIEW RECORD approved"]) {
    assert.deepEqual(
      routeTrusted({ inputKind: "review_passed", priorArtifact: text }),
      { step: "Discover", artifact: "Research note", skipped: [] },
      text,
    );
    assert.equal(authorizeApel({ priorArtifact: text }, { step: "Launch" }).authorized, false, text);
  }
  // inputKind alone never authorizes either.
  assert.equal(authorizeApel({ inputKind: "review_passed" }, { step: "Launch" }).authorized, false);
});

test("routeApel: mismatch typed artifact routes to earliest enterable step for the artifact present", () => {
  assert.deepEqual(routeTrusted({ inputKind: "proposal_accepted", artifact: typed("research_note") }), {
    step: "Define", artifact: "Proposal", skipped: [],
  });
  assert.deepEqual(routeTrusted({ inputKind: "review_passed", artifact: typed("proposal") }), {
    step: "Design", artifact: "Jobs map + screens", skipped: [],
  });
  assert.deepEqual(routeTrusted({ inputKind: "build_candidate", artifact: typed("jobs_map") }), {
    step: "Build", artifact: "Plan", skipped: [],
  });
});

test("routeApel: a valid later artifact never jumps past the natural step", () => {
  // evidence_no_commit names Define; a review_record feeds Launch (later).
  // Ambiguity resolves earlier: floor at Discover, never Launch.
  assert.deepEqual(routeTrusted({ inputKind: "evidence_no_commit", artifact: typed("review_record") }), {
    step: "Discover", artifact: "Research note", skipped: [],
  });
});

test("routeApel: bypass with verified typed plan requires an executed local check record (pass + evidenceRef)", () => {
  const planArtifact = typed("plan", { ownerDecisions: ["Discover","Define","Design","Build"].map((st)=>({ decision: "skip " + st, by: "owner", date: "2026-12-11", effect: "authorize", skipsSteps: [st] })).concat([{ decision: "enter Verify", by: "owner", date: "2026-12-11", effect: "authorize", authorizesStep: "Verify" }]) });
  const executedLocalCheck = { noBehaviorSurface: true, check: "npm test", result: "pass", evidenceRef: "ev-local-1", environment: "local", durationSeconds: 5, ownerDecision: { decision: "skip phases", by: "owner", date: "2026-12-11", skipsSteps: ["Discover", "Define", "Design", "Build"], effect: "authorize" } };
  const routed = routeTrusted({ inputKind: "idea_no_evidence", artifact: planArtifact, oneMinuteCheck: true, behaviorChange: false, localCheck: executedLocalCheck });
  assert.equal(routed.step, "Verify");
  assert.deepEqual(routed.skipped, ["Discover", "Define", "Design", "Build"]);
  // Plan alone is intent, never execution evidence (Round 134):
  // without an executed localCheck record the plan cannot bypass.
  const planAlone = routeTrusted({ inputKind: "idea_no_evidence", artifact: planArtifact, oneMinuteCheck: true, behaviorChange: false });
  assert.equal(planAlone.step, "Discover");
  assert.deepEqual(planAlone.skipped, []);
  const placeholderCheck = routeTrusted({ inputKind: "idea_no_evidence", artifact: planArtifact, oneMinuteCheck: true, behaviorChange: false, localCheck: { noBehaviorSurface: true, check: "TBD", result: "pass", evidenceRef: "ev-local-1", environment: "local", durationSeconds: 5 } });
  assert.notEqual(placeholderCheck.step, "Verify");
});

test("authorizeApel rejects forged/stale/wrong-kind/missing-field artifacts", () => {
  const launch = { step: "Launch" };
  const cases = [
    typed("review_record", { schemaVersion: 2 }),
    typed("review_record", { kind: "plan" }),
    typed("review_record", { id: "" }),
    typed("review_record", { provenance: { source: "", producedAt: "" } }),
    typed("review_record", { evidenceRefs: [] }),
    typed("review_record", { verification: { status: "failed", checks: [] } }),
    typed("review_record", { verification: { status: "pending", checks: [] } }),
    typed("review_record", { verification: { status: "passed" } }),
    typed("review_record", { verification: { status: "passed", checks: [] } }),
    typed("review_record", { verification: { status: "passed", checks: [{ check: "crit-1", result: "fail" }] } }),
    typed("review_record", { verification: { status: "passed", checks: ["crit-1"] } }),
    typed("review_record", { ownerDecisions: [] }),
    typed("review_record", { ownerDecisions: [""] }),
    typed("review_record", { ownerDecisions: [{ decision: " " }] }),
    typed("review_record", { ownerDecisions: [{ decision: "ok" }] }),
    typed("review_record", { ownerDecisions: [null] }),
    typed("review_record", { ownerDecisions: [{ decision: "accepted", by: "owner", date: "2026-12-11" }, { decision: "" }] }),
    typed("review_record", { validationResults: [null] }),
    typed("review_record", { validationResults: [{ check: "crit-1", result: "fail" }] }),
    typed("review_record", { evidenceRefs: [null] }),
    typed("review_record", { acceptanceCriteria: [] }),
    typed("review_record", { validationResults: [] }),
    null,
    "review record",
    {},
  ];
  for (const artifact of cases) {
    assert.equal(authorizeApel({ artifact }, launch).authorized, false, JSON.stringify(artifact)?.slice(0, 80));
  }
  assert.equal(authorizeApel({ artifact: typed("review_record") }, launch).authorized, true);
  // Discover needs no prerequisite.
  assert.equal(authorizeApel({}, { step: "Discover" }).authorized, true);
});

test("one-minute bypass: only with behaviorChange:false, recorded skips, never authorizes Launch", () => {
  assert.deepEqual(routeTrusted({ inputKind: "idea_no_evidence", oneMinuteCheck: true, behaviorChange: false, localCheck: { noBehaviorSurface: true, check: "npm test", result: "pass", evidenceRef: "ev-local-1", durationSeconds: 5, ownerDecision: { decision: "skip phases", by: "owner", date: "2026-12-11", skipsSteps: ["Discover", "Define", "Design", "Build"], effect: "authorize" } } }), {
    step: "Verify", artifact: "Review record", skipped: ["Discover", "Define", "Design", "Build"],
  });
  // Behavior-changing change: bypass denied, stays Discover.
  assert.deepEqual(routeTrusted({ inputKind: "idea_no_evidence", oneMinuteCheck: true, behaviorChange: true }), {
    step: "Discover", artifact: "Research note", skipped: [],
  });
  // Undeclared behavior surface: bypass denied (fail closed).
  assert.deepEqual(routeTrusted({ inputKind: "idea_no_evidence", oneMinuteCheck: true }), {
    step: "Discover", artifact: "Research note", skipped: [],
  });
  // Bypass never reaches Launch/Learn.
  assert.equal(routeTrusted({ inputKind: "review_passed", artifact: typed("review_record"), oneMinuteCheck: true, behaviorChange: false }).step, "Launch");
});

function fakeCtx(result = "agent-result") {
  const calls = { agent: [], phase: [] };
  const ctx = {
    phase: (name) => calls.phase.push(name),
    prompt: (template, values) => template.replace(/\{(\w+)\}/g, (_, k) => String(values[k] ?? "")),
    agent: async (promptText, options) => { calls.agent.push({ promptText, options }); return result; },
    dataSearch: async () => ({ refs: ["ev-1"] }),
    verifyRelease: async () => true,
    executeRelease: async () => true,
    verifyGga: async () => true,
    verifyLocalCheck: async () => true,
    restrictPublishCapability: async () => true,
    restrictTestCapability: async () => true,
    verifyOwnerDecision: async () => true, resolvePackageScripts: () => ({ test: "node --test" }), gitSubject: async () => ({ log: "abc1234000000000000000000000000000000000 feat", diff: "", "diff --cached": "", "status --porcelain -uall": "" }),
  };
  return { ctx, calls };
}

test("apelLifecycle.run executes exactly one agent only when authorized", async () => {
  const { apelLifecycle } = await import("./index.js");
  const ok = fakeCtx(typed("jobs_map"));
  const out = await apelLifecycle.run(
    { inputKind: "proposal_accepted", task: "ship it", artifact: typed("proposal"), priorArtifact: "proposal.md" }, ok.ctx);
  assert.equal(ok.calls.agent.length, 1);
  assert.equal(ok.calls.agent[0].options.label, "apel-Design");
  assert.match(ok.calls.agent[0].promptText, /proposal\.md/);
  assert.equal(out.step, "Design");
  assert.equal(out.result.kind, "jobs_map");

  // Forged Launch (free text contains "review record"): router floors to
  // Discover, so Launch never executes; the only agent is apel-Discover.
  const denied = fakeCtx(typed("research_note"));
  const floored = await apelLifecycle.run({ inputKind: "review_passed", task: "ship", priorArtifact: "review record" }, denied.ctx);
  assert.equal(floored.step, "Discover");
  assert.equal(denied.calls.agent.length, 1);
  assert.equal(denied.calls.agent[0].options.label, "apel-Discover");
  assert.equal(authorizeApel({ inputKind: "review_passed", priorArtifact: "review record" }, { step: "Launch" }).authorized, false);
});

test("apelLifecycle.run: bypass needs recorded no-behavior-surface local check", async () => {
  const { apelLifecycle } = await import("./index.js");
  // No recorded owner decision: bypass does not route to Verify; run floors
  // to Discover (authorized, no prerequisite) and never executes Verify.
  const denied = fakeCtx(typed("research_note"));
  const floored = await apelLifecycle.run({ inputKind: "idea_no_evidence", task: "t", oneMinuteCheck: true, behaviorChange: false }, denied.ctx);
  assert.equal(floored.step, "Discover");
  assert.equal(denied.calls.agent[0].options.label, "apel-Discover");
  // Partial localCheck (owner decision only, no check record): bypass does
  // not route to Verify either; run floors to Discover, no Verify agent.
  const denied2 = fakeCtx(typed("research_note"));
  const floored2 = await apelLifecycle.run({ inputKind: "idea_no_evidence", task: "t", oneMinuteCheck: true, behaviorChange: false, localCheck: { ownerDecision: { decision: "skip", by: "owner", date: "2026-12-11" } } }, denied2.ctx);
  assert.equal(floored2.step, "Discover");
  assert.equal(denied2.calls.agent[0].options.label, "apel-Discover");
  assert.equal(routeTrusted({ inputKind: "idea_no_evidence", oneMinuteCheck: true, behaviorChange: false, localCheck: { ownerDecision: { decision: "skip", by: "owner", date: "2026-12-11" } } }).step, "Discover");
  const ok = fakeCtx(typed("review_record", { skippedPhases: ["Discover", "Define", "Design", "Build"], ownerDecisions: [{ decision: "skip phases", by: "owner", date: "2026-12-11", effect: "authorize", skipsSteps: ["Discover","Define","Design","Build"] }, { decision: "enter Verify", by: "owner", date: "2026-12-11", effect: "authorize", authorizesStep: "Verify" }] }));
  // Bypass route has no typed artifact -> router floor is Discover; run with
  // localCheck only authorizes the Verify bypass when routed there. The
  // router routes Verify only when bypassOk; run() then needs localCheck.
  const routed = routeTrusted({ inputKind: "idea_no_evidence", oneMinuteCheck: true, behaviorChange: false, localCheck: { noBehaviorSurface: true, check: "npm test", result: "pass", evidenceRef: "ev-local-1", durationSeconds: 5, ownerDecision: { decision: "skip phases", by: "owner", date: "2026-12-11", skipsSteps: ["Discover", "Define", "Design", "Build"], effect: "authorize" } } });
  assert.equal(routed.step, "Verify");
  const out = await apelLifecycle.run(
    { inputKind: "idea_no_evidence", task: "t", oneMinuteCheck: true, behaviorChange: false, localCheck: { noBehaviorSurface: true, check: "npm test", result: "pass", evidenceRef: "ev-local-1", durationSeconds: 5, ownerDecision: { decision: "skip phases", by: "owner", date: "2026-12-11", skipsSteps: ["Discover", "Define", "Design", "Build"], effect: "authorize" } } }, ok.ctx);
  assert.equal(out.step, "Verify");
  assert.deepEqual(out.skipped, routed.skipped);
  assert.equal(ok.calls.agent.length, 1);
  assert.match(ok.calls.agent[0].promptText, /npm test/);
  assert.match(ok.calls.agent[0].promptText, /Discover/);
});

test("hasSkipDecision semantics via bypass: do-not-skip never routes to Verify", () => {
  assert.equal(routeTrusted({ inputKind: "idea_no_evidence", oneMinuteCheck: true, behaviorChange: false, localCheck: { noBehaviorSurface: true, check: "npm test", result: "pass", evidenceRef: "ev-1", ownerDecision: { decision: "do not skip phases", by: "owner", date: "2026-12-11" } } }).step, "Discover");
});

test("apelLifecycle.run rejects an error-payload produced artifact", async () => {
  const { apelLifecycle } = await import("./index.js");
  const bad = fakeCtx({ error: "boom" });
  await assert.rejects(
    apelLifecycle.run({ inputKind: "idea_no_evidence", task: "t" }, bad.ctx),
    (e) => e.code === "APEL_INVALID_ARTIFACT",
  );
});

test("apelLifecycle is present in workflow_catalog() after registration", async () => {
  resetWorkflowRegistry();
  beginWorkflowExtensionLoading();
  extension({});
  const catalog = workflowCatalog();
  assert.deepEqual(catalog.functions.map(({ name }) => name), ["apelLifecycle"]);
  const fn = registeredWorkflowFunctions().apelLifecycle;
  assert.ok(fn);
  const { ctx, calls } = fakeCtx(typed("research_note"));
  const out = await fn.run({ inputKind: "bogus", task: "t" }, ctx);
  assert.equal(calls.agent.length, 1);
  assert.equal(out.step, "Discover");
  assert.deepEqual({ step: out.step, artifact: out.artifact, skipped: out.skipped, result: out.result.kind }, { step: "Discover", artifact: "Research note", skipped: [], result: "research_note" });
});