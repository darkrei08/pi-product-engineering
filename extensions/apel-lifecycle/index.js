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
const STEP_ORDER = ["Discover", "Define", "Design", "Build", "Verify", "Launch", "Learn"];
const ROUTE_BY_STEP = Object.fromEntries(Object.values(ROUTES).map((r) => [r.step, r]));
const VERIFY_INDEX = STEP_ORDER.indexOf("Verify");

// Artifact required to enter each step (Section 1 predecessors): Discover
// needs none, Research note feeds Define, Proposal feeds Design, Jobs map
// feeds Build, Plan feeds Verify, Review record feeds Launch, Release
// record feeds Learn.
const REQUIRED_ARTIFACT = {
  Discover: null,
  Define: "Research note",
  Design: "Proposal",
  Build: "Jobs map",
  Verify: "Plan",
  Launch: "Review record",
  Learn: "Release record",
};
const FEEDS_STEP = [
  ["research note", "Define"],
  ["proposal", "Design"],
  ["jobs map", "Build"],
  ["plan", "Verify"],
  ["review record", "Launch"],
  ["release record", "Learn"],
  ["dated observations", "Learn"],
];

function normalizeArtifactText(value) {
  if (typeof value !== "string") return null;
  return ` ${value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
}

function artifactMatches(priorArtifact, core) {
  const text = normalizeArtifactText(priorArtifact);
  return text !== null && text.includes(` ${core} `);
}

function routeForPriorArtifact(priorArtifact, natural) {
  const required = REQUIRED_ARTIFACT[natural.step];
  // Discover needs no artifact, so a provided priorArtifact always matches it.
  if (required === null) return natural;
  if (artifactMatches(priorArtifact, required.toLowerCase())) return natural;
  const text = normalizeArtifactText(priorArtifact);
  if (text !== null) {
    for (const [core, step] of FEEDS_STEP) {
      if (text.includes(` ${core} `)) return ROUTE_BY_STEP[step];
    }
  }
  return ROUTE_BY_STEP.Discover;
}

// Pure router: same input -> same output. Ambiguity resolves to the earlier
// step (Discover). The one-minute check enters at Verify only when the
// routed step is before Verify, recording exactly the steps it skips; for
// Verify/Launch/Learn inputs the bypass is ignored. When priorArtifact is
// provided (not undefined) and does not match the artifact required to
// enter the natural step, routing falls back to the earliest enterable step
// for the artifact actually present.
export function routeApel(input) {
  const key = input?.inputKind;
  const natural = typeof key === "string" && Object.hasOwn(ROUTES, key) ? ROUTES[key] : EARLIEST;
  const route = input?.priorArtifact !== undefined ? routeForPriorArtifact(input.priorArtifact, natural) : natural;
  if (input?.oneMinuteCheck === true) {
    const index = STEP_ORDER.indexOf(route.step);
    if (index < VERIFY_INDEX) {
      return {
        step: "Verify",
        artifact: ROUTE_BY_STEP.Verify.artifact,
        skipped: STEP_ORDER.slice(index, VERIFY_INDEX),
      };
    }
  }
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
