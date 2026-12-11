# TODO & tech debt

## Open

- [ ] Define product scope, tech stack, and repo layout; record them in `.ai/CONTEXT.md` and `.ai/conventions.md`.
- [x] APEL Phase 0 upstream evaluation and synthesis - done 2026-12-11 (`.ai/decisions/0002-apel-phase0-upstream-adoption.md`, Engram #3606; 4 Herdr sessions in workspace `w1AH` completed and closed).
- [ ] APEL lifecycle contracts: deterministic phase router + proposal/plan/review/release contracts per ADR 0002 decision 2 and BMAD decision 4 (coupling test, Ready-for-Development). Tracked as GitHub #1 (`ready-for-agent`).
- [ ] APEL Discover/Define artifacts: pm-skills subset (10-12 skills) as output contracts behind pi-skill-fit per ADR 0002 decision 5. Tracked as GitHub #2 (`ready-for-agent`).
- [ ] APEL Design/Verify primitives: measured screenshot capture, deterministic graders, fresh-context read-only verdict loop per ADR 0002 decision 6. Tracked as GitHub #3 (`ready-for-agent`).
- [x] First commit + push of the scaffold - done 2026-12-10 (`85a20b4` on `origin/dev`, GGA.STATUS PASSED after 10 review rounds).
- [ ] Re-add OCI/GHCR publication (`.github/workflows/publish-oci.yml` + real `Dockerfile`) only when product code ships an image; removed before first commit as speculative placeholder per GGA review.

## Tech debt

- [ ] `.gga` and `agents/gga-pi` are relative symlinks to sibling `pi-dotenv`; they break on a clone without that adjacent checkout (same pattern as sibling repos in `pi.dev/`). Paid off by: publishing a self-contained `.gga` (regular file, like `setup-ai`) if standalone clones ever need GGA.

## Someday / maybe

- [ ] Populate `.ai/bootstrap.d/` with regenerators for local state beyond the Engram cache.
