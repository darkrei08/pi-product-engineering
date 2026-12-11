# TODO & tech debt

## Open

- [ ] Define product scope, tech stack, and repo layout; record them in `.ai/CONTEXT.md` and `.ai/conventions.md`.
- [x] APEL Phase 0 upstream evaluation and synthesis - done 2026-12-11 (`.ai/decisions/0002-apel-phase0-upstream-adoption.md`, Engram #3606; 4 Herdr sessions in workspace `w1AH` completed and closed).
- [x] APEL implementation batch (implement-spec): capture sampler (#9), lifecycle router workflow (#10), grader runner (#15), verdict-loop skill (#12), pm-skills linking (#11 cross-repo in pi-dotenv PR #20) - implemented on integration branch `feat/apel-implementation` via per-ticket worktrees, two-axis code-review + fix pass (38 tests green), merged to `dev` via PR #14. Duplicate verdict ticket #13 closed as duplicate of #12; grader canonical ticket is #15 (#12 was misnumbered during creation).
- [ ] APEL follow-ups (not started): canonical linking of `skills/apel-verdict-loop` under `~/.agents/skills/`; live verdict-loop run against a real product target; grader geometry checks and capture 5-token human spot-check (deferred in v1 headers); triggers overrides for pm-skills only if ranking under-triggers in practice.
- [x] APEL lifecycle contracts: deterministic phase router + proposal/plan/review/release contracts per ADR 0002 decision 2 and BMAD decision 4 (coupling test, Ready-for-Development). Delivered 2026-12-11 via GitHub #1 / PR #5 (`docs/apel/lifecycle-contracts.md`), merged to `dev`, issue closed.
- [x] APEL Discover/Define artifacts: pm-skills subset (10-12 skills) as output contracts behind pi-skill-fit per ADR 0002 decision 5. Delivered 2026-12-11 via GitHub #2 / PR #6 (`docs/apel/discover-define-subset.md`), merged to `dev`, issue closed. Skill linking under `~/.agents/skills/` remains a separate operator-approved step.
- [x] APEL Design/Verify primitives: measured screenshot capture, deterministic graders, fresh-context read-only verdict loop per ADR 0002 decision 6. Delivered 2026-12-11 via GitHub #3 / PR #7 (`docs/apel/design-primitives.md`), merged to `dev`, issue closed. Implementation needs follow-up issues.
- [x] First commit + push of the scaffold - done 2026-12-10 (`85a20b4` on `origin/dev`, GGA.STATUS PASSED after 10 review rounds).
- [ ] Re-add OCI/GHCR publication (`.github/workflows/publish-oci.yml` + real `Dockerfile`) only when product code ships an image; removed before first commit as speculative placeholder per GGA review.

## Tech debt

- [ ] `.gga` and `agents/gga-pi` are relative symlinks to sibling `pi-dotenv`; they break on a clone without that adjacent checkout (same pattern as sibling repos in `pi.dev/`). Paid off by: publishing a self-contained `.gga` (regular file, like `setup-ai`) if standalone clones ever need GGA.

## Someday / maybe

- [ ] Populate `.ai/bootstrap.d/` with regenerators for local state beyond the Engram cache.
