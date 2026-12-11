# APEL Design/Verify primitives

Status: specification only. Decision record:
`.ai/decisions/0002-apel-phase0-upstream-adoption.md` decision 6.
Evidence: Engram #3605 (`apel/design-engineering-cluster`); pinned
depth-1 clones re-verified 2026-12-11. No primitive is implemented by
this document; each needs a follow-up implementation issue once this
specification is accepted. Author-declared figures in upstream repos
(token-per-lens claims, quality bars) are signals, not measured proof.

Canonical neighbors that stay in force: gentle-design (canvas directions,
design-system sync), impeccable (critique/audit/polish), pi-data-search
(the only browser/research boundary), pi-ext-roles (judge/builder
separation via roles), pi-skill-fit (selection), Engram + `.ai/`
(iteration state). The primitives below fill measured gaps only.

## Gap table

| Capability | Already covered by | Gap this spec fills |
|---|---|---|
| Design tokens from code | gentle-design sync, impeccable DESIGN.md | Tokens measured from a screenshot (Primitive 1) |
| Visual critique | impeccable critique/audit | Deterministic, re-runnable graders (Primitive 2) |
| Build vs judge separation | pi-ext-roles (in principle) | Enforced fresh-context read-only verdict loop with state (Primitive 3) |
| Reference comparison | gentle-design compares to own system tokens | Comparison anchored to live references (Primitive 3) |

## Primitive 1: measured screenshot capture

Source: WCF900905/screenshot-to-design-system@030e3007a82991113a04b9e0454824b4ad2ef9c7
(`SKILL.md` 8 steps, `scripts/sample_colors.py`), MIT.

Specification:

- Capture reads controls, not pages: sample pixel colors per UI control
  (button, input, card, text block). Sampling the page background is
  forbidden; layout and icons are out of scope for capture.
- Output is semantic tokens (color roles, type treatments) where every
  token carries `source: screenshot` (measured) or `source: inferred`
  (estimated by the agent). Inferred tokens MUST be listed separately and
  MUST NOT be presented as measured.
- Contrast pairs are derived from sampled foreground/background control
  pairs, not from global page averages.
- Verification: re-running capture on the same screenshot MUST produce
  identical measured tokens (deterministic sampler, pinned script);
  a human spot-check of at least 5 tokens against the screenshot is
  recorded in the capture artifact.

Adaptation rules: the upstream `curl|bash` installer is rejected outright;
the sampler script may be adapted only as owned APEL code with the MIT
notice retained, pinned by SHA at adoption time. Browser access for
taking the screenshot goes through pi-data-search.

## Primitive 2: deterministic graders

Source: AgentsORG/design-engineering@a79af5c5161dfa36a5cf2ab6423528936bc76df3
(`bench/` grader files, `scripts/grade.mjs` pattern), MIT with upstream
Apache-2.0 notices in its attribution files (retain both).

Specification:

- A grader is a per-task, machine-checkable file: named checks over the
  rendered artifact (geometry, contrast ratios, token usage, presence/
  absence of elements), each check returning pass/fail with measured
  values, never prose impressions.
- The pass bar is hidden from the builder agent: graders live outside the
  builder context; the builder receives only failing check names needed
  to correct (see Primitive 3 loop), not thresholds to game.
- Caps: checks per grader are capped (more checks is not more rigor; each
  check must map to a user-visible failure). Judges may only raise a
  failure cap, never lower the bar.
- Grader output is a stable report (task id, check id, measured value,
  threshold, verdict) consumable by CI and by Primitive 3 state.
- Verification: a grader MUST fail on a deliberately broken fixture
  (seeded defect) and pass on the reference fixture; both fixtures are
  part of the deliverable when implementation is scheduled.

Adaptation rules: adopt the bench/grader pattern as specification only.
Rejected from this repo: its skill-router (pi-skill-fit is canonical),
its 13-agent council (pi-ext-roles owns roles), the `eve` runtime, and
multi-harness sync machinery.

## Primitive 3: fresh-context read-only verdict loop

Sources: davidgarciagordo/design-review@1db8af8d67a7bdf65a2ca1ace39e81fe50a4409a
(step 0-7 orchestrator, read-only lenses, gate hook, `verdict.json`
pattern), MIT with upstream attribution retained; and
rithvikx/design-loop@15c420009ffdc79792f0ffde3ab8c7a4aaa51e89
(WORKFLOW/GAUNTLET protocols, iteration ledger), MIT.

Specification:

- Separation: the judge runs in a fresh context that never saw the build
  conversation. Judge lenses are read-only; only the builder role edits.
- Context pack built once per loop: reference material (live references
  chosen by the operator, own design-system tokens, Primitive 1 capture,
  Primitive 2 grader report). Lenses read the pack; they do not re-gather
  context divergently.
- ASK gate: before any fix is applied, the user confirms the proposed fix
  set (multi-select). No silent self-approval loop.
- Verdict artifact: a binary, machine-readable verdict (pass/fail against
  the stated bar, e.g. alive/templated/flat-style classification reduced
  to blocking findings or none), with finding IDs stable across rounds.
- Iteration state machine: one objective per iteration; issue ledger
  P0 (blocking) to P3 (cosmetic); regression check against the last
  accepted state before accepting new work; anti-thrash stop after 2
  consecutive iterations that fail to improve the ledger; hard cap of
  3 fix rounds per loop; explicit `NOT VERIFIED` state whenever evidence
  is missing (no screenshot, no grader run, stale reference).
- State lives in Engram + `.ai/` (canonical memory), not in a second
  JSON state system.

Adaptation rules: browser automation is rewired to pi-data-search (the
upstream agent-browser dependency is rejected as a competing browser
boundary); skill dependencies resolve to already-installed skills
(impeccable, gentle-design family) selected by pi-skill-fit. Runtime
installs at review time (`npx` fetches, clone-on-demand, `curl|bash`)
are forbidden by this specification: anything needed must be pinned and
installed through the normal operator-approved path before the loop runs.

## Rejected (per ADR 0002)

- design-engineering: skill-router, council/multi-agent runtime, `eve`
  runtime, motion/sound graph nodes (out of scope at specification stage)
- plaid@002ea93300572480789719717852dbb7e3107057 (MIT, OPTIONAL intake
  reference only): whole Idea-to-Build pipeline and image-to-design.md
  estimation without a render/compare loop
- design-loop: JSON state files as a second memory, mandatory external
  tooling preconditions
- design-review: agent-browser dependency, runtime skill installs,
  hook-as-enforcement beyond a verdict check
- screenshot-to-design-system: `curl|bash` installer

## Attribution

- WCF900905/screenshot-to-design-system@030e3007a82991113a04b9e0454824b4ad2ef9c7, MIT.
- AgentsORG/design-engineering@a79af5c5161dfa36a5cf2ab6423528936bc76df3, MIT
  plus upstream Apache-2.0 notices (`docs/NOTICE.md`); retain both.
- davidgarciagordo/design-review@1db8af8d67a7bdf65a2ca1ace39e81fe50a4409a, MIT
  plus upstream attribution (`references/attribution.md`); retain both.
- rithvikx/design-loop@15c420009ffdc79792f0ffde3ab8c7a4aaa51e89, MIT.
- BuildGreatProducts/plaid@002ea93300572480789719717852dbb7e3107057, MIT
  (reference only; no adapted text in this specification).

Retain copyright and permission notices in copies or substantial portions.
