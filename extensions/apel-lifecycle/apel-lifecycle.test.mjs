import assert from "node:assert/strict";
import test from "node:test";
import {
  beginWorkflowExtensionLoading,
  registeredWorkflowFunctions,
  resetWorkflowRegistry,
  workflowCatalog,
} from "pi-extensible-workflows";
import extension, { routeApel } from "./index.js";

const ROWS = [
  ["idea_no_evidence", "Discover", "Research note"],
  ["evidence_no_commit", "Define", "Proposal"],
  ["proposal_accepted", "Design", "Jobs map + screens"],
  ["design_accepted", "Build", "Plan"],
  ["build_candidate", "Verify", "Review record"],
  ["review_passed", "Launch", "Release record"],
  ["released_with_data", "Learn", "Dated observations under hypothesis IDs; superseded recommendation"],
];

test("routeApel selects the Section 1 next step and artifact for every row", () => {
  for (const [inputKind, step, artifact] of ROWS) {
    assert.deepEqual(routeApel({ inputKind }), { step, artifact, skipped: [] }, inputKind);
  }
});

test("routeApel resolves unknown or missing input to the earliest step", () => {
  const earliest = { step: "Discover", artifact: "Research note", skipped: [] };
  assert.deepEqual(routeApel({ inputKind: "not_a_kind" }), earliest);
  for (const inputKind of ["toString", "constructor", "__proto__"]) {
    assert.deepEqual(routeApel({ inputKind }), earliest, inputKind);
  }
  assert.deepEqual(routeApel({}), earliest);
  assert.deepEqual(routeApel(null), earliest);
  assert.deepEqual(routeApel(undefined), earliest);
});

test("routeApel records the one-minute bypass into Verify", () => {
  assert.deepEqual(routeApel({ inputKind: "idea_no_evidence", oneMinuteCheck: true }), {
    step: "Verify",
    artifact: "Review record",
    skipped: ["Discover", "Define", "Design", "Build"],
  });
});

function fakeCtx(result = "agent-result") {
  const calls = { agent: [], phase: [] };
  const ctx = {
    phase: (name) => calls.phase.push(name),
    prompt: (template, values) =>
      template.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? "")),
    agent: async (promptText, options) => {
      calls.agent.push({ promptText, options });
      return result;
    },
  };
  return { ctx, calls };
}

test("apelLifecycle.run makes exactly one agent call for the routed step", async () => {
  const { ctx, calls } = fakeCtx();
  // Import the definition through the registered function after registration
  // below would freeze the registry; the exported definition is used here via
  // a fresh registration in the catalog test. Run the definition directly:
  const { apelLifecycle } = await import("./index.js");
  const out = await apelLifecycle.run(
    { inputKind: "proposal_accepted", task: "ship it", priorArtifact: "proposal.md" },
    ctx,
  );
  assert.equal(calls.agent.length, 1);
  assert.equal(calls.agent[0].options.label, "apel-Design");
  assert.match(calls.agent[0].promptText, /Design/);
  assert.match(calls.agent[0].promptText, /ship it/);
  assert.match(calls.agent[0].promptText, /proposal\.md/);
  assert.deepEqual(calls.phase, ["Design"]);
  assert.deepEqual(out, {
    step: "Design",
    artifact: "Jobs map + screens",
    skipped: [],
    result: "agent-result",
  });
});

test("apelLifecycle is present in workflow_catalog() after registration", async () => {
  resetWorkflowRegistry();
  beginWorkflowExtensionLoading();
  extension({});
  const catalog = workflowCatalog();
  assert.deepEqual(
    catalog.functions.map(({ name }) => name),
    ["apelLifecycle"],
  );
  const fn = registeredWorkflowFunctions().apelLifecycle;
  assert.ok(fn);
  const { ctx, calls } = fakeCtx("registered-result");
  const out = await fn.run({ inputKind: "bogus", task: "t" }, ctx);
  assert.equal(calls.agent.length, 1);
  assert.deepEqual(out, {
    step: "Discover",
    artifact: "Research note",
    skipped: [],
    result: "registered-result",
  });
});
