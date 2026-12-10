# Project context

## Purpose

`pi-product-engineering` - scaffolded 2026-12-10 with agent/memory configuration and the publication pipeline. Product scope to be defined by the operator; no product code exists yet.

## Architecture & structure

- `AGENTS.md` - entry point; `## Agent skills` block points to `docs/agents/`
- `docs/agents/` - issue tracker (GitHub), triage labels, domain docs config (setup-matt-pocock-skills)
- `.ai/` - repository-persistent memory, authoritative Markdown source of truth
- `.engram/chunks/` - machine-readable Engram sync cache (committed with `.ai/`)
- `.gga` - symlink to shared GGA reviewer profile in sibling `pi-dotenv`
- `agents/gga-pi` - symlink to sibling `pi-dotenv/agents/gga-pi` (GGA Pi bridge)
- `package.json` - npm package manifest (v0.1.0, `publishConfig.access: public`); the publish workflows read name/version from it
- `.github/workflows/` - `check.yml` (PR/push `dev`), `publish.yml` (npm trusted publishing + GitHub Release on `v*` tag). No OCI workflow yet: re-add one (with a real Dockerfile) only when product code ships an image (see `.ai/todo.md`).
- `CONTRIBUTING.md`, `REVIEW_RULES.md`, `CHANGELOG.md`, `README.md`, `.gitattributes`, `.codex/hooks.json` (Graphify Codex hook)

No product architecture yet. Release flow: merging to `dev` publishes nothing; a maintainer tags `v<package.json version>` and the workflow verifies tag==version and that HEAD is the tagged commit, then publishes npm (OIDC provenance) and a GitHub Release from `CHANGELOG.md`.

## Tech stack

- Node.js `>=22` (package.json `engines`); CI uses Node 22 (publish) / 24 (check).
- GitHub: https://github.com/darkrei08/pi-product-engineering (public, branch `dev`).
- Product stack: not defined yet - record it here when chosen.

## Boundaries & non-goals

- No product code yet; do not assume a product stack or layout beyond the scaffold above.
- `.engram/` chunks are derived cache; `.ai/*.md` wins on conflict.

## External dependencies & services

- Engram project: `pi-product-engineering` (local DB `~/.engram`, regenerable)
- Issue tracker: GitHub Issues via `gh` (see `docs/agents/issue-tracker.md`)

## Where memory lives

- `.ai/CONTEXT.md` - this file
- `.ai/conventions.md` - conventions adopted
- `.ai/decisions/` - ADRs
- `.ai/changelog.md` - notable changes
- `.ai/problems.md` - problems + solutions
- `.ai/reviews/` - review outcomes
- `.ai/todo.md` - open work
- `.ai/directives.md` - repo-specific operator directives
- `.ai/manifest.yml` - declarative manifest read by `aimem bootstrap`
- `.engram/chunks/` - Engram cache, committed
