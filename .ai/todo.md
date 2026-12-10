# TODO & tech debt

## Open

- [ ] Define product scope, tech stack, and repo layout; record them in `.ai/CONTEXT.md` and `.ai/conventions.md`.
- [ ] First commit + push of the scaffold (`AGENTS.md`, `CONTRIBUTING.md`, `REVIEW_RULES.md`, `.gitattributes`, `.github/`, `docs/agents/`, `.ai/`, `.engram/`, `.gga`, `agents/gga-pi`, `.gitignore`, `.codex/`, `package.json`, `CHANGELOG.md`, `README.md`) - awaiting operator go-ahead. Note: the commit triggers the GGA pre-commit review and the graphify post-commit rebuild.
- [ ] Re-add OCI/GHCR publication (`.github/workflows/publish-oci.yml` + real `Dockerfile`) only when product code ships an image; removed before first commit as speculative placeholder per GGA review.

## Tech debt

- [ ] `.gga` and `agents/gga-pi` are relative symlinks to sibling `pi-dotenv`; they break on a clone without that adjacent checkout (same pattern as sibling repos in `pi.dev/`). Paid off by: publishing a self-contained `.gga` (regular file, like `setup-ai`) if standalone clones ever need GGA.

## Someday / maybe

- [ ] Populate `.ai/bootstrap.d/` with regenerators for local state beyond the Engram cache.
