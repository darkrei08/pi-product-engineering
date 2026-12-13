# TODO & tech debt

## Open

- [ ] APEL Round 3 runtime capability closure (#32/#33, 2026-12-13): capability matrix + WCB decision (ADR 0003) landed on branch `feat/apel-wcb-wave-a`; upstream tickets darkrei08/pi-extensible-workflows#21 (generic capability registry) and darkrei08/pi-data-search#38 (stable dataSearch surface). Wave A adapter TESTED (zero-model probe + preflight doctor, `scripts/apel/preflight.mjs`); live Discover on current HEAD BLOCKED fail-closed on the exa discovery credential in the headless harness (child agent never ran). Verify/Launch/Learn capabilities (`verifyOwnerDecision`, `verifyLocalCheck`, `verifyGga`, `verifyRelease`, `executeRelease`, scoped production tests) remain MISSING. #41 unchanged: first VCEL slice still gated on operator-approved surface.

- [x] Product scope, tech stack, and repo layout defined and recorded in `.ai/CONTEXT.md` (Purpose, Architecture & structure, Tech stack) and `.ai/conventions.md` - done; update those sections as they change.
- [x] APEL Phase 0 upstream evaluation and synthesis - done 2026-12-11 (`.ai/decisions/0002-apel-phase0-upstream-adoption.md`, Engram #3606; 4 Herdr sessions in workspace `w1AH` completed and closed).
- [x] APEL implementation batch (implement-spec): capture sampler (#9), lifecycle router workflow (#10), grader runner (#15), verdict-loop skill (#12), pm-skills linking (#11 cross-repo in pi-dotenv PR #20) - implemented on integration branch `feat/apel-implementation` via per-ticket worktrees, two-axis code-review + fix pass (38 tests green), merged to `dev` via PR #14. Duplicate verdict ticket #13 closed as duplicate of #12; grader canonical ticket is #15 (#12 was misnumbered during creation).
- [x] APEL grader geometry checks (#17): `within_bounds`, `min_size` and `no_overlap` measured against artifact rects in the Primitive 2 grader - done via PR #21 (implementation on `feat/apel-followups`).
- [x] APEL capture 5-token spot-check (#18): sampler emits a deterministic `spot_check` manifest and `--verify-spotcheck` verifies `human_hex` annotations - done via PR #21 (implementation on `feat/apel-followups`).
- [ ] APEL live e2e (#19) - partial: gated live test landed via PR #21 (implementation on `feat/apel-followups`; skips unless `APEL_LIVE_E2E=1`). Live proof NOT VERIFIED: provider-blocked (no provider available to run the headless `pi` session), so the real-session verdict-loop run against a product target remains open.
- [x] APEL canonical linking of `skills/apel-verdict-loop` (#20): canonical copy under `~/.agents/skills/` byte-identical to repo source, pi-dotenv manifest `default: false` - done via pi-dotenv PR #21 merged to `dev`; linker verify OK, pi-skill-fit rank 1.
- [ ] APEL follow-ups still open: live verdict-loop run against a real product target (see #19 above); triggers overrides for pm-skills only if ranking under-triggers in practice.
- [x] APEL lifecycle contracts: deterministic phase router + proposal/plan/review/release contracts per ADR 0002 decision 2 and BMAD decision 4 (coupling test, Ready-for-Development). Delivered 2026-12-11 via GitHub #1 / PR #5 (`docs/apel/lifecycle-contracts.md`), merged to `dev`, issue closed.
- [x] APEL Discover/Define artifacts: pm-skills subset (10-12 skills) as output contracts behind pi-skill-fit per ADR 0002 decision 5. Delivered 2026-12-11 via GitHub #2 / PR #6 (`docs/apel/discover-define-subset.md`), merged to `dev`, issue closed. Skill linking under `~/.agents/skills/` remains a separate operator-approved step.
- [x] APEL Design/Verify primitives: measured screenshot capture, deterministic graders, fresh-context read-only verdict loop per ADR 0002 decision 6. Delivered 2026-12-11 via GitHub #3 / PR #7 (`docs/apel/design-primitives.md`), merged to `dev`, issue closed. Implementation needs follow-up issues.
- [x] First commit + push of the scaffold - done 2026-12-10 (`85a20b4` on `origin/dev`, GGA.STATUS PASSED after 10 review rounds).
- [ ] Re-add OCI/GHCR publication (`.github/workflows/publish-oci.yml` + real `Dockerfile`) only when product code ships an image; removed before first commit as speculative placeholder per GGA review.

## Tech debt

- [ ] `.gga` and `agents/gga-pi` are relative symlinks to sibling `pi-dotenv`; they break on a clone without that adjacent checkout (same pattern as sibling repos in `pi.dev/`). Paid off by: publishing a self-contained `.gga` (regular file, like `setup-ai`) if standalone clones ever need GGA.

## Someday / maybe

- [ ] Populate `.ai/bootstrap.d/` with regenerators for local state beyond the Engram cache.
