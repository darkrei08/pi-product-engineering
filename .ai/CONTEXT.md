# Project context

## Purpose

`pi-product-engineering` - APEL (Agentic Product Engineering Loop) for the operator's Pi ecosystem: a seven-phase lifecycle (Discover, Define, Design, Build, Verify, Launch, Learn) with VCEL (Visual Closed-Loop Engineering) as its visual subsystem. Code under `scripts/apel/` (sampler, grader, verdict-check), `extensions/apel-lifecycle/` (authorization gate), `skills/apel-verdict-loop/` (Primitive 3 skill) and `test/apel/`. Per-capability states (IMPLEMENTED/TESTED/RUNTIME VERIFIED/NOT VERIFIED/RELEASED) live in `README.md`; Round 3 GGA receipts in `docs/apel/gga-receipts-r3.md`. Runtime verification state (2026-12-13, #32): the ca9d408 live E2E PASS covers only that 144-line router (`agent`/`prompt`/`phase`); the wider gate on current HEAD is not runtime verified beyond the Wave A Discover scope below. Installed pi-extensible-workflows 6.4.0 provides none of the ten trusted `ctx.*` capabilities the #24 gate consumes. Wave A adapter composes Discover/`gitSubject`/`resolvePackageScripts` from native host channels (TESTED, zero-model probe + `scripts/apel/preflight.mjs`); live re-verification on current HEAD PASSED 2026-12-13 for Discover scope only (canonical research_search, provider donsetch; see capability matrix). Earlier EXA BLOCKED attempts superseded for that scope. `verifyOwnerDecision`/`verifyLocalCheck`/`verifyGga`/`verifyRelease`/`executeRelease` remain MISSING (fail-closed); WCB decision and ownership in `.ai/decisions/0003-wcb-workflow-capability-bridge.md`, matrix in `docs/apel/capability-matrix.md`. The full visual loop on a real surface is Round 4 (#41), gated on an operator-approved surface.

## Architecture & structure

- `AGENTS.md` - entry point; `## Agent skills` block points to `docs/agents/`
- `docs/agents/` - issue tracker (GitHub), triage labels, domain docs config (setup-matt-pocock-skills)
- `.ai/` - repository-persistent memory, authoritative Markdown source of truth
- `.engram/chunks/` - machine-readable Engram sync cache (committed with `.ai/`)
- `.gga` - symlink to shared GGA reviewer profile in sibling `pi-dotenv`
- `agents/gga-pi` - symlink to sibling `pi-dotenv/agents/gga-pi` (GGA Pi bridge)
- `scripts/apel/` - APEL Primitive 1/2 scripts (`sample.mjs`, `grade.mjs`), Primitive 3 ledger checker (`verdict-check.mjs`), shared `internal/text-png.mjs`, `NOTICES.md`
- `extensions/apel-lifecycle/` - APEL lifecycle router workflow extension (Section 1)
- `skills/apel-verdict-loop/` - APEL Primitive 3 verdict-loop skill
- `test/apel/` - Node test suites for the APEL primitives (`node --test` via `npm test`)
- `package.json` - npm package manifest (v0.1.2, `publishConfig.access: public`); the publish workflows read name/version from it
- `.github/workflows/` - `check.yml` (PR/push `dev`), `publish.yml` (npm trusted publishing + GitHub Release on `v*` tag). No OCI workflow yet: re-add one (with a real Dockerfile) only when product code ships an image (see `.ai/todo.md`).
- `CONTRIBUTING.md`, `REVIEW_RULES.md`, `CHANGELOG.md`, `README.md`, `.gitattributes`, `.codex/hooks.json` (Graphify Codex hook)

Product architecture is the APEL lifecycle gate plus VCEL primitives under `scripts/`, `extensions/`, `skills/` and `test/`; there is no other product code. Release flow: merging to `dev` publishes nothing; a maintainer tags `v<package.json version>` and the workflow verifies tag==version and that HEAD is the tagged commit, runs the deterministic tests and the isolated package smoke, checks npm registry integrity fail-closed when the version already exists, then publishes npm (OIDC provenance) and a GitHub Release from `CHANGELOG.md`.

## Tech stack

- Node.js `>=22` (package.json `engines`); CI uses Node 22 (publish) / 24 (check).
- GitHub: https://github.com/darkrei08/pi-product-engineering (public, branch `dev`).
- Product stack: Node.js ESM (`scripts/apel/*.mjs`, tests via `node --test`); Pi package consuming `pi-extensible-workflows` as a peer dependency. No other runtime stack is present.

## Boundaries & non-goals

- APEL code exists (`scripts/`, `extensions/`, `skills/`, `test/`); no other product code. Do not assume a product stack or layout beyond the APEL primitives above. A structurally valid verdict ledger proves ledger consistency only; judge isolation, read-only enforcement, operator authorization, and evidence provenance are separate claims (see `docs/apel/visual-evidence-contract.md` Boundaries).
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
