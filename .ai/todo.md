# TODO & tech debt

## Open

- [ ] Define product scope, tech stack, and repo layout; record them in `.ai/CONTEXT.md` and `.ai/conventions.md`.
- [x] First commit + push of the scaffold - done 2026-12-10 (`85a20b4` on `origin/dev`, GGA.STATUS PASSED after 10 review rounds).
- [ ] Re-add OCI/GHCR publication (`.github/workflows/publish-oci.yml` + real `Dockerfile`) only when product code ships an image; removed before first commit as speculative placeholder per GGA review.

## Tech debt

- [ ] `.gga` and `agents/gga-pi` are relative symlinks to sibling `pi-dotenv`; they break on a clone without that adjacent checkout (same pattern as sibling repos in `pi.dev/`). Paid off by: publishing a self-contained `.gga` (regular file, like `setup-ai`) if standalone clones ever need GGA.

## Someday / maybe

- [ ] Populate `.ai/bootstrap.d/` with regenerators for local state beyond the Engram cache.
