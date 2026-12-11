# APEL Discover/Define subset (pm-skills)

Status: specification. Decision record:
`.ai/decisions/0002-apel-phase0-upstream-adoption.md` decision 5.
Evidence: Engram #3604 (`apel.upstream-eval.pm-skills-agent-skills`),
pinned depth-1 clones inspected 2026-12-11. This document stages the
subset specification only; linking canonical skill copies under
`~/.agents/skills/` via the skills linker is a separate, operator-approved
cross-repo step and is NOT part of this change.

## Approved subset (12 skills)

Upstream: product-on-purpose/pm-skills at pinned commit
3c3f17a1ca290f05b6aca5c7be0012711756be14 (v2.36.0, 2026-12-10).
Every entry below ships `references/TEMPLATE.md` and
`references/EXAMPLE.md` in the pinned clone; APEL consumes those output
contracts (artifact shape), not upstream workflows or sequencing.
`metadata.phase` values verified from each `SKILL.md` frontmatter.

| Skill | Upstream path | metadata.phase | Output contract (summary) |
|---|---|---|---|
| discover-market-sizing | `skills/discover-market-sizing/SKILL.md` | discover | TAM/SAM/SOM triangulation (top-down, bottom-up, comparable) with source-graded confidence |
| discover-competitive-analysis | `skills/discover-competitive-analysis/SKILL.md` | discover | 3-5 competitors compared on features, pricing, positioning |
| discover-interview-synthesis | `skills/discover-interview-synthesis/SKILL.md` | discover | Interview corpus synthesized into insights, patterns, recommendations |
| discover-journey-map | `skills/discover-journey-map/SKILL.md` | discover | Stages, touchpoints, emotional curve, pain points, moments of truth |
| discover-stakeholder-summary | `skills/discover-stakeholder-summary/SKILL.md` | discover | Stakeholders mapped by needs, concerns, influence, engagement |
| define-problem-statement | `skills/define-problem-statement/SKILL.md` | define | Problem framing: user impact, business context, success criteria |
| define-jtbd-canvas | `skills/define-jtbd-canvas/SKILL.md` | define | Jobs to be Done canvas: functional, emotional, social dimensions |
| define-opportunity-tree | `skills/define-opportunity-tree/SKILL.md` | define | Outcome to opportunities to candidate solutions tree |
| define-hypothesis | `skills/define-hypothesis/SKILL.md` | define | Testable hypothesis with success metrics and validation approach |
| define-prioritization-framework | `skills/define-prioritization-framework/SKILL.md` | define | RICE/ICE/MoSCoW/Kano with applicability filter; refuses fabricated scores |
| foundation-persona | `skills/foundation-persona/SKILL.md` | (none in frontmatter) | Evidence-calibrated persona, canonical v2.5 output contract |
| foundation-lean-canvas | `skills/foundation-lean-canvas/SKILL.md` | (none in frontmatter) | One-page lean canvas, nine blocks (plus `html-template.html`) |

Notes:

- The two foundation skills carry no `metadata.phase`; APEL treats them as
  phase `discover` inputs (evidence about users/market) for routing.
- Whole-set context cost if loaded indiscriminately is about 140k tokens;
  the subset MUST stay behind pi-skill-fit selection (see Integration).
- Per-skill `updated` frontmatter dates run ahead of the pinned commit
  date and are advisory only. Pin by commit SHA
  3c3f17a1ca290f05b6aca5c7be0012711756be14 on any adoption.

## Integration rule (no competing selector)

- pi-skill-fit remains the sole skill selector, unchanged. Subset skills
  trigger through their `description` prose, which its token matcher
  already consumes; `metadata.phase` is surfaced as the APEL
  Discover/Define phase tag.
- Local `triggers:` overrides MAY be added only where description prose
  under-triggers in practice, recorded per skill when added.
- Sequencing stays in pi-extensible-workflows; research execution stays
  in pi-data-search; dispatch stays in pi-herdr-orchestration. APEL
  consumes TEMPLATE/EXAMPLE output contracts as artifact specs:
  problem statement, JTBD canvas, opportunity tree, prioritization
  table, PRD inputs.

Explicitly excluded (competing surfaces, per ADR 0002):

- `pm-skill-router` and `pm-workflow-orchestrator` (compete with
  pi-skill-fit and pi-herdr-orchestration dispatch)
- `using-agent-skills` (addyosmani/agent-skills meta-selector; direct
  competitor of pi-skill-fit)
- pm-skills sub-agents (`agents/*.md`), commands (`commands/*.md`),
  prose `_workflows/*.md` chains, Claude hooks, and
  `utility-pm-critic` / `pm-skill-auditor` (compete with GGA)
- tool-sprint and utility families beyond the 12 above

## OPTIONAL: agent-skills elicitation pattern

Source: addyosmani/agent-skills at pinned commit
57d90c8b288b6d87787e6451f24af6e095ef4488 (v0.6.19, MIT), verdict OPTIONAL
in ADR 0002 decision 5. No import in this change.

Dedupe outcome (from the Phase 0 evaluation, Engram #3604): `interview-me`
(one question at a time to roughly 95% intent confidence) overlaps the
locally installed `grilling` skill's elicitation role; the only net-new
element identified is its stop-rule plus explicit confidence number. If
adopted later, that pattern enters as APEL Define-phase prompt content
under pi-skill-fit selection, after a fresh dedupe check against the
then-current `grilling` skill. `idea-refine` remains a possible second
cherry-pick on the same terms. The agent-skills spec/plan/build/verify/
ship stack is not adopted: it duplicates gentle-ai, issue-ops, tdd,
code-review, and GGA, and contains no market/user/prioritization
artifacts.

## Attribution

- product-on-purpose/pm-skills, pinned at
  3c3f17a1ca290f05b6aca5c7be0012711756be14, Apache License 2.0 (Apache-2.0).
  Duties: include a copy of the LICENSE, mark modified files, do not use
  upstream trademarks, patent grant included. No NOTICE file exists in
  the pinned repo.
- addyosmani/agent-skills, pinned at
  57d90c8b288b6d87787e6451f24af6e095ef4488, MIT License, Copyright (c)
  2025 Addy Osmani. Duty: retain copyright and permission notice in
  copies or substantial portions.
