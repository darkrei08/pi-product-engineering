import { registerWorkflowExtension } from "pi-extensible-workflows";

// Section 1 of docs/apel/lifecycle-contracts.md. Keys are the input kinds the
// launch note (docs/apel/lifecycle-launch.md) documents.
const ROUTES = {
  idea_no_evidence: { step: "Discover", artifact: "Research note" },
  evidence_no_commit: { step: "Define", artifact: "Proposal" },
  proposal_accepted: { step: "Design", artifact: "Jobs map + screens" },
  design_accepted: { step: "Build", artifact: "Plan" },
  build_candidate: { step: "Verify", artifact: "Review record" },
  review_passed: { step: "Launch", artifact: "Release record" },
  released_with_data: {
    step: "Learn",
    artifact: "Dated observations under hypothesis IDs; superseded recommendation",
  },
};

const EARLIEST = ROUTES.idea_no_evidence;
const BYPASS_SKIPPED = ["Discover", "Define", "Design", "Build"];

// Pure router: same input -> same output. Ambiguity resolves to the earlier
// step (Discover); the one-minute check enters at Verify with skips recorded.
export function routeApel(input) {
  if (input?.oneMinuteCheck === true) {
    return { step: "Verify", artifact: "Review record", skipped: [...BYPASS_SKIPPED] };
  }
  const key = input?.inputKind;
  const route = typeof key === "string" && Object.hasOwn(ROUTES, key) ? ROUTES[key] : EARLIEST;
  return { step: route.step, artifact: route.artifact, skipped: [] };
}

export const apelLifecycle = {
  description:
    "Route an APEL input kind to its next lifecycle step and run one agent for that step's artifact.",
  input: {
    type: "object",
    properties: {
      inputKind: { type: "string" },
      task: { type: "string" },
      priorArtifact: { type: "string" },
      oneMinuteCheck: { type: "boolean" },
    },
    additionalProperties: false,
  },
  output: {
    type: "object",
    properties: {
      step: { type: "string" },
      artifact: { type: "string" },
      skipped: { type: "array", items: { type: "string" } },
      result: {},
    },
    required: ["step", "artifact", "skipped", "result"],
    additionalProperties: false,
  },
  async run(input, ctx) {
    const { step, artifact, skipped } = routeApel(input);
    ctx.phase?.(step);
    const result = await ctx.agent(
      ctx.prompt(
        "Run APEL {step}. Produce the {artifact} artifact for the task below.\n\nTask: {task}\nPrior artifact: {prior}",
        {
          step,
          artifact,
          task: typeof input?.task === "string" ? input.task : "",
          prior: typeof input?.priorArtifact === "string" ? input.priorArtifact : "none",
        },
      ),
      { label: `apel-${step}` },
    );
    return { step, artifact, skipped, result };
  },
};

export default function extension() {
  registerWorkflowExtension({
    version: "0.1.0",
    headline: "APEL lifecycle",
    source: import.meta.url,
    functions: { apelLifecycle },
  });
}
