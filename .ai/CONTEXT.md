# Project context

## Purpose

`pi-product-engineering` - scaffolded 2026-12-10 with agent/memory configuration and the publication pipeline. Product scope and stack are not defined yet; APEL primitive code now exists under `scripts/apel/`, `extensions/apel-lifecycle/`, `skills/apel-verdict-loop/` and `test/apel/`.

## Architecture & structure

- `AGENTS.md` - entry point; `## Agent skills` block points to `docs/agents/`
- `docs/agents/` - issue tracker (GitHub), triage labels, domain docs config (setup-matt-pocock-skills)
- `.ai/` - repository-persistent memory, authoritative Markdown source of truth
- `.engram/chunks/` - machine-readable Engram sync cache (committed with `.ai/`)
- `.gga` - symlink to shared GGA reviewer profile in sibling `pi-dotenv`
- `agents/gga-pi` - symlink to sibling `pi-dotenv/agents/gga-pi` (GGA Pi bridge)
- `scripts/apel/` - APEL Primitive 1/2 scripts (`sample.mjs`, `grade.mjs`, shared `internal/text-png.mjs`, `NOTICES.md`)
- `extensions/apel-lifecycle/` - APEL lifecycle router workflow extension (Section 1)
- `skills/apel-verdict-loop/` - APEL Primitive 3 verdict-loop skill
- `test/apel/` - Node test suites for the APEL primitives (`node --test` via `npm test`)
- `package.json` - npm package manifest (v0.1.0, `publishConfig.access: public`); the publish workflows read name/version from it
- `.github/workflows/` - `check.yml` (PR/push `dev`), `publish.yml` (npm trusted publishing + GitHub Release on `v*` tag). No OCI workflow yet: re-add one (with a real Dockerfile) only when product code ships an image (see `.ai/todo.md`).
- `CONTRIBUTING.md`, `REVIEW_RULES.md`, `CHANGELOG.md`, `README.md`, `.gitattributes`, `.codex/hooks.json` (Graphify Codex hook)

No product architecture beyond the APEL primitives under `scripts/`, `extensions/`, `skills/` and `test/` yet; product scope and stack remain undefined. Release flow: merging to `dev` publishes nothing; a maintainer tags `v<package.json version>` and the workflow verifies tag==version and that HEAD is the tagged commit, then publishes npm (OIDC provenance) and a GitHub Release from `CHANGELOG.md`.

## Tech stack

- Node.js `>=22` (package.json `engines`); CI uses Node 22 (publish) / 24 (check).
- GitHub: https://github.com/darkrei08/pi-product-engineering (public, branch `dev`).
- Product stack: not defined yet - record it here when chosen.

## Boundaries & non-goals

- APEL primitive code exists (`scripts/`, `extensions/`, `skills/`, `test/`); no other product code. Do not assume a product stack or layout beyond the scaffold and the APEL primitives above; product scope and stack remain undefined.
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
