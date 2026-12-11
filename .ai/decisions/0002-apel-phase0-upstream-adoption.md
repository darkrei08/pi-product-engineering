# 0002 - APEL adopts upstream contracts thinly, never wholesale

- **Status:** Accepted
- **Date:** 2026-12-11
- **Supersedes:** -
- **Superseded-by:** -

## Context

APEL (Agentic Product Engineering Loop) is a lightweight, evidence-driven
product orchestration layer on top of the existing Pi ecosystem. It is
explicitly not another agent runtime, browser framework, model router, skill
selector, memory system, or persistent service. Canonical owners already
exist: pi-extensible-workflows (deterministic workflows), pi-ext-roles
(per-role model routing), pi-model-fit (model/effort selection), pi-skill-fit
(skill selection), pi-data-search (research/browser boundary),
pi-herdr-orchestration (multi-agent dispatch), GGA (review gate), Engram +
`.ai/` (memory), gentle-design/impeccable (design).

Phase 0 evaluated upstream product-engineering systems against that stack
with pinned SHAs (via `gh` + depth-1 clones, static reading only; no runtime
installs, no upstream eval suites executed). Four evaluation sessions ran in
Herdr workspace `w1AH` (panes p2-p5); their reports are the evidence base.

| Upstream | Pinned SHA | License | Stars/forks | Verdict |
|---|---|---|---|---|
| phuryn/product-engineering | `620997e47bab98022d0de05bffd11b8edbd4b639` | MIT (Apache-2.0 exceptions in `static-audit`/`ui-design`) | 1125/123 | ADAPT thin |
| garrytan/gstack | `cfe13e57f69296f7ca740ab147dd84e7a1b7222d` | MIT | 143.5k/21.3k | REFERENCE, runtime REJECT |
| bmad-code-org/BMAD-METHOD v7.2.1 | `5b9138e610fb5f9d16e302b4be3f5f031f440864` | MIT + separate trademark grant | 56.5k/6.3k | ADAPT contracts only |
| product-on-purpose/pm-skills v2.36.0 | `3c3f17a1ca290f05b6aca5c7be0012711756be14` | Apache-2.0 | 861/109 | ADAPT Discover+Define subset |
| addyosmani/agent-skills v0.6.19 | `57d90c8b288b6d87787e6451f24af6e095ef4488` | MIT | 124118/12919 | OPTIONAL cherry-pick |
| AgentsORG/design-engineering | `a79af5c` | MIT (+ Apache-2.0 upstream notices) | 65/12 | REFERENCE, graders only |
| BuildGreatProducts/plaid | `002ea93` | MIT | 220/26 | OPTIONAL intake reference |
| rithvikx/design-loop | `15c4200` | MIT | 2/0 | ADAPT loop control only |
| davidgarciagordo/design-review | `1db8af8` | MIT (+ upstream attribution) | 0/0 | ADAPT Verify shape only |
| WCF900905/screenshot-to-design-system | `030e300` | MIT | 8/0 | ADAPT capture primitive |

All evidence is pinned-SHA static reading. Author-declared figures (gstack
context-bill, design-review token claims, design-loop quality bar 95) are
signals, not locally measured proof.

## Decision

1. **No wholesale adoption, fork, or vendoring of any evaluated repo.**
   APEL takes contracts, artifacts, and metrics only, rewritten in APEL
   format with copyright/license retention and pinned SHA attribution.
2. **phuryn/product-engineering: ADAPT thin.** Take five contracts: lifecycle
   router (input to next step to artifact, plus 1-minute-change bypass),
   proposal contract (claim kinds with source/date, feasibility before
   screens, weakest consequential assumption plus experiment, jobs map),
   plan contract (key assumptions first, builder hours per part, phases,
   files, tests, acceptance), review contract feeding GGA (subject from git,
   anti-steering brief, INTRODUCED vs PRE-EXISTING, stated stopping rule),
   release contract (exit code is the gate, omissions declared, tag after
   verification). Reject plugin/marketplace packaging, delegation wrapper
   CLIs and reviewer selection, `review.py`, the vendor `app-stack`, and
   auto-invoked skill sets (pi-skill-fit stays the only selector).
3. **gstack: REFERENCE only.** Its per-skill context-bill and delete-what-
   loses eval discipline are worth imitating as measurement practice. Its
   Bun toolchain, browser daemon, GBrain memory, founder router, and
   Claude-bound hooks are a persistent service plus competing selector and
   memory: rejected under APEL constraints.
4. **BMAD-METHOD: ADAPT contracts only.** Take the coupling test
   (seams in parent, detail in child), Ready-for-Development bar (paths,
   dependency order, provable EARS acceptance criteria, zero placeholders),
   single-goal 900-1600 token plan, and altitude-based ceremony. Reject
   named personas, party mode, its router/facilitation engine, ticketing,
   and the separate Loop runner: pi-ext-roles, pi-skill-fit, PiWorkflow,
   and issue-ops already own those surfaces. BMad trademarks are not
   granted by the MIT license; any adapted material ships unbranded.
5. **pm-skills: ADAPT a Discover+Define subset only** (discover 5 + define 5
   + `foundation-persona` + `foundation-lean-canvas`), consumed as output
   contracts (TEMPLATE/EXAMPLE pairs) selected by pi-skill-fit via its
   `metadata.phase` frontmatter. Exclude its sub-agents, commands, prose
   workflows, hooks, and critic/auditor skills (competing selectors,
   orchestrators, and review gates). **agent-skills: OPTIONAL**, at most
   `interview-me`/`idea-refine` as elicitation patterns after dedupe
   against the installed `grilling` skill; its meta-selector
   `using-agent-skills` and spec/build/verify/ship stack duplicate
   pi-skill-fit, gentle-ai, issue-ops, tdd, and GGA.
6. **Design cluster: ADAPT three primitives only.** (a) Measured screenshot
   capture: per-control pixel sampling with `source: screenshot|inferred`
   tagging (screenshot-to-design-system; drop its `curl|bash` installer).
   (b) Deterministic per-task graders with hidden bar (design-engineering
   bench). (c) Fresh-context read-only verdict loop: context-pack once,
   ASK gate, binary verdict file, issue ledger P0-P3, regression vs last
   accepted, anti-thrash after 2 failures, max 3 rounds
   (design-review + design-loop), rewired to pi-data-search instead of
   agent-browser and to installed skills instead of runtime installs.
   plaid remains an OPTIONAL image-to-design.md intake reference.

## Consequences

- APEL stays a thin composition layer: every canonical Pi selector,
  dispatcher, memory, and gate keeps sole ownership of its surface.
- Each adoption is a small, attributable, reversible contract/port of
  primitives; upstream sync burden stays near zero because nothing is
  vendored wholesale.
- The gaps APEL still owes are now named work units: lifecycle contracts,
  Discover/Define artifacts, and the three design primitives, each tracked
  as a GitHub issue referencing this ADR.
- Residual risk: upstream claims were not runtime-verified here. Any
  primitive that later gains code must re-verify against the pinned SHA
  and this repo's own acceptance commands before landing.

## Evidence

- Engram: `apel/phase0-synthesis` (#3606), `apel.upstream-eval.pm-skills-
  agent-skills` (#3604), `apel/design-engineering-cluster` (#3605).
- Session transcripts: `~/.pi/agent/sessions/2026-12-11T11-22-*.jsonl`
  (Herdr workspace `w1AH`, panes p2-p5, all completed idle).
- Clones (depth-1, disposable): `/tmp/apel-gstack`, `/tmp/apel-bmad`,
  `/tmp/apel-pm-skills`, `/tmp/apel-agent-skills`,
  `/tmp/apel-design-cluster`, `/tmp/product-engineering`.
