# APEL lifecycle contracts

Status: specification, derived thinly from upstream contracts (see
Attribution). Decision record: `.ai/decisions/0002-apel-phase0-upstream-adoption.md`
decisions 2 and 4. This document states the contracts APEL workflows must
satisfy; it does not implement them. Execution stays with the canonical Pi
owners: pi-extensible-workflows (deterministic routing), pi-ext-roles and
pi-model-fit (roles and models), pi-skill-fit (skill selection),
pi-data-search (research), pi-herdr-orchestration (dispatch), GGA (review
gate), Engram + `.ai/` (memory).

Normative keywords: MUST, MUST NOT, SHOULD, MAY are to be read as in RFC 2119.

## 1. Lifecycle router

Source: phuryn/product-engineering@620997e47bab98022d0de05bffd11b8edbd4b639
`product/skills/start-here/SKILL.md:70-84`.

The router is a deterministic workflow node, not model-invoked prose. Given
the input kind, it MUST select exactly one next step and name its artifact:

| Input kind | Next step | Artifact |
|---|---|---|
| Idea, no evidence yet | Discover | Research note (Section 2 claims) |
| Evidence gathered, no commitment | Define | Proposal (Section 2) |
| Proposal accepted | Design | Jobs map + screens (Section 2) |
| Design accepted | Build | Plan (Section 3) |
| Build candidate exists | Verify | Review record (Section 4) |
| Review passed | Launch | Release record (Section 5) |
| Released, usage data exists | Learn | Dated observations under hypothesis IDs; superseded recommendation |

Rules:

- A change verifiable in one minute (single local check, no behavior
  surface change) MUST skip proposal and plan and enter at Verify.
- Skipping or deferring a step is allowed only when the owner records it in
  the artifact; silent skips are violations.
- The router function MUST be pure: same input kind + artifact state, same
  next step. Ambiguity resolves to the earlier step, never a later one.

Routing is not authorization (R3-03). The pure router `routeApel`
selects the earliest step the typed artifact present can enter, with
the `inputKind` naming the intended step: without a typed artifact
that `authorizeApel` admits for that step, the router floors to the
earliest enterable step (usually Discover) and `apelLifecycle.run`
refuses to execute any later phase.
The table above therefore names the intended step per input kind,
not the executed route: e.g. `build_candidate` without a typed
`plan` floors to Discover in the router and never executes Verify.
`apelLifecycle.run` refuses to execute a phase without a typed artifact
passing `authorizeApel`. Free-text `priorArtifact` is display-only
context and never authorizes any step: a string containing
"review record" does not enter Launch, and `inputKind` alone never does.

Typed artifact contract (schemaVersion 1, smallest useful shape):
`{kind, schemaVersion, id, provenance:{source, commit?, producedAt},
evidenceRefs[], verification:{status, checks[]}, ownerDecisions[],
acceptanceCriteria[], validationResults[]}`. Required kind per step:
Define <- research_note, Design <- proposal, Build <- jobs_map,
Verify <- plan, Launch <- review_record, Learn <- release_record.
Missing field, wrong kind, empty owner decision, or non-passed
verification denies execution. The verified typed artifact is passed
to the phase agent in the prompt.

The gate validates receipt-shaped proofs (GGA status/provider/runner/
commit/outputDigest, release manifestVersion + artifactProof digest +
releaseChecks exit codes). Re-verifying those receipts against the live
GGA run, the real package manifest, and the built artifact is the
caller/release workflow duty (Section 5); this pure gate never claims
to have executed them. shortcut: in-process receipt validation only,
upgrade when a caller-side verifier runs GGA/manifest checks.

Produced artifacts are validated structurally only (kind, schema,
provenance, evidence, verification status/checks, stage fields). They
MUST NOT be required to already carry the owner approval for the next
step: approval to ENTER a step is checked by `authorizeApel` on the
input artifact at execution time, never as a precondition on producing
the artifact. Launch execution additionally requires the caller-side
`verifyGga(artifact)` check to confirm the review record against the
live GGA run; a receipt-shaped artifact alone never authorizes Launch.
Launch completes only after the host executes the release: after
`ctx.verifyRelease(result)` passes on the produced release_record,
the host runs tag/publish via `ctx.executeRelease(result)`; without
that execution Launch is denied, never reported complete.

Owner decisions in the artifact are records, not trusted authority:
the gate validates their shape and wording only. Execution requires
the trusted workflow context to confirm them first: `apelLifecycle.run`
calls `ctx.verifyOwnerDecision(decisions)` (artifact decisions and the
bypass `localCheck.ownerDecision`) and denies the step when the
verifier is absent or refuses. Verifying that a decision really came
from the owner (signed record, issue/PR comment, or equivalent trusted
source) is the caller workflow duty behind that verifier, exactly like
GGA receipt verification. shortcut: verifier absence denies (fail
closed); the trusted-source check itself lives in the caller workflow,
not in this pure gate.

One-minute bypass: only with `oneMinuteCheck:true` AND
`behaviorChange:false`, entering at Verify with skipped steps recorded.
It never authorizes Launch/Learn and never skips Verify evidence. An
executed local check record is ALWAYS required — including when a
typed plan is present (a plan alone is intent, never execution
evidence): `{noBehaviorSurface:true, check, result:"pass",
evidenceRef, durationSeconds (measured, 0-60), ownerDecision}`
naming the owner decision to skip the phases, confirmed by the
trusted `ctx.verifyLocalCheck`. The check must be a single
unchained command matching the plan test when a plan is present.

## 2. Proposal contract

Source: phuryn/product-engineering@620997e47bab98022d0de05bffd11b8edbd4b639
`product/skills/propose/SKILL.md` (claim table, feasibility, jobs map).

Every factual claim in a proposal MUST carry a kind and a source:

| Claim kind | Requirement |
|---|---|
| Observed fact | Source + date the observation was made |
| Owner constraint | Named owner decision + date |
| Agent inference | Stated reasoning, marked inference |
| Unsupported assumption | Explicitly labeled; never presented as fact |

Requirements:

- Alternatives: at most 5 real alternatives, including "do nothing", each
  with the evidence that would change the ranking.
- Feasibility MUST be assessed before any screen or design artifact.
- The single most consequential weak assumption MUST be named, with the
  cheapest experiment that tests it and the date by which it will be tested.
- Requirements provenance MUST distinguish seen (observed in use), asked
  (stated by owner/users), and assumed.
- Jobs map (Design input): one row per job - job, screen, question the
  screen answers, primary action. No screen without a job; no job without
  a question.
- Research execution MUST go through pi-data-search; the contract defines
  claim discipline, not a fetch mechanism.

## 3. Plan contract

Source: phuryn/product-engineering@620997e47bab98022d0de05bffd11b8edbd4b639
`product/skills/start-here/SKILL.md:95-110` (plan prompt) and
`app-stack/skills/app-lifecycle/SKILL.md:21-48` (done-when discipline,
contract text only; the vendor stack itself is rejected, see Rejected).

A build plan MUST contain, in this order:

1. Key assumptions first: what the request means in product terms, any
   wrong numbers or wording found in the request, decisions reserved to
   the owner.
2. Work breakdown: builder hours per part and total, phases or releases,
   files/modules touched, tests to run, acceptance criteria per part.
3. Done-when per phase: the first phase whose done-when criterion is still
   open is the current phase. A phase with no testable done-when criterion
   is not a phase; rewrite it.
4. Production-touching tests run only with explicit owner go-ahead,
   recorded in the plan.

BMAD additions - bmad-code-org/BMAD-METHOD@5b9138e610fb5f9d16e302b4be3f5f031f440864
(`skills/bmad-build/workflow.md`, `help/altitudes.md`):

- Coupling test: if a change can be described and verified inside one
  module boundary, it stays a single-goal task; detail belongs in the child,
  seams and contracts in the parent. Ceremony scales with altitude
  (fix < feature < initiative), not with headcount.
- Ready-for-Development bar: exact paths, dependency order, acceptance
  criteria in EARS form (who/what reacts to what event) that a reviewer can
  prove true or false, and zero placeholders ("TBD", "appropriate handling")
  anywhere in the plan.

## 4. Review contract (feeds GGA)

Source: phuryn/product-engineering@620997e47bab98022d0de05bffd11b8edbd4b639
`agent-harness/skills/independent-review/SKILL.md:41-69,113-184`
(contract text only; its CLI wrapper and reviewer selection are rejected).

- Subject MUST be computed from git (`log`, `diff`, `diff --cached`, `status --porcelain
  -uall`), never from the author's summary. The author summary is evidence,
  not scope. `status --porcelain -uall` lists untracked filenames without
  their contents, so when untracked files are present the host subject
  carries an `untrackedFingerprint` over their contents: it must be
  identical before and after the review, repeated in the record's subject,
  and matched again at Launch. A scoped production-test capability granted
  for Verify is revoked to `no-production-tests` in a `finally` after the
  agent, success or failure.
- Reviewer brief has five parts: subject, claimed outcome, constraints,
  known risks, and an explicit anti-steering line ("find what is wrong;
  do not validate the author's framing").
- Every finding is labeled INTRODUCED (by this change) or PRE-EXISTING.
- Triage opens with Q0, written in one sentence: what goes wrong for the
  person affected. Findings that cannot answer Q0 are dropped.
- Severity ranks harm to the affected person before rarity.
- Stopping rule MUST be stated before review starts. Default for APEL:
  zero INTRODUCED findings above Low, and zero High/Critical of any age.
- Rounds are numbered. A short round re-checks only what failed before.
  Findings claimed fixed MUST be verified by hand (rerun or read), not
  trusted from the author's report.
- This contract feeds the GGA gate; it does not create a second gate or a
  second findings ledger.

## 5. Release contract

Source: phuryn/product-engineering@620997e47bab98022d0de05bffd11b8edbd4b639
`product/skills/release-gate/SKILL.md:53-118` (contract text only).

- Inherited state ("CI was green", "tests passed earlier") is a claim, not
  evidence. The gate is the exit code of checks run for this release, not
  counts printed by a script.
- Everything omitted MUST be declared with a reason and a return trigger
  (what event causes it to be done later).
- The tag/version MUST be applied only after verification passes, and MUST
  equal the version in the package manifest.
- Release MUST prove add+remove (or equivalent) that the built artifact
  serves the exact reviewed commit.
- Preview/go messages MUST name every suite that did not run. Silence is
  not a go.

## 6. Hand-off invariants

- Each step's artifact is the next step's only required input; chat history
  MUST NOT be load-bearing. Anything needed later lands in the artifact,
  `.ai/`, or a GitHub issue.
- Learn step: new observations are appended under the original hypothesis
  IDs with dates; status becomes supported, weakened, refuted, or
  untested. A replaced recommendation supersedes the old one in place;
  both MUST NOT remain active side by side.
- Attribution travels with the artifact: any contract text adapted from
  upstream keeps its copyright/license notice (see Attribution).

## Rejected (per ADR 0002)

From phuryn/product-engineering@620997e47bab98022d0de05bffd11b8edbd4b639:
plugin/marketplace packaging, `openai.yaml` flags, delegation wrapper CLIs,
reviewer/model selection, `review.py`, the vendor `app-stack` skills,
`embedded-agents` templates, auto-invoked skill sets (pi-skill-fit is the
only selector), `flight-deck` status boards, guardrail hooks.

From bmad-code-org/BMAD-METHOD@5b9138e610fb5f9d16e302b4be3f5f031f440864:
named personas and party mode, the facilitation/router engine, ticketing
and memlog memory, the external Loop runner, and all BMad branding
(trademarks are not granted by the MIT license; adapted material ships
unbranded).

## Attribution

- phuryn/product-engineering, pinned at
  620997e47bab98022d0de05bffd11b8edbd4b639, MIT License, Copyright (c) 2026
  Pawel Huryn. Two upstream skills (`static-audit`, `ui-design`) carry
  Apache-2.0 adaptations; they are not used here. Retain this notice in
  copies or substantial portions of the adapted contract text.
- bmad-code-org/BMAD-METHOD, pinned at
  5b9138e610fb5f9d16e302b4be3f5f031f440864 (v7.2.1), MIT License,
  Copyright (c) 2025 BMad Code LLC. BMad marks are trademarks and are NOT
  licensed by the MIT grant. Retain this notice in copies or substantial
  portions of the adapted contract text.
