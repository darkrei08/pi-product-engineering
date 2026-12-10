# REVIEW_RULES.md - pi-product-engineering

Review changes against THESE rules, not generic style conventions. Adapted from
the shared policy in `pi-dotenv` (`REVIEW_RULES.md` there covers that repo's
dotfiles/installer specifics; the repo-invariant rules carry over below).

## What this repo is

- New repository (scaffolded 2026-12-10): agent/memory scaffolding only, no
  product code yet. Update this section when a stack lands.
- `AGENTS.md` — complete operator directives (copied from the installed Pi
  settings file) + `## Agent skills` + `## Memory`.
- `.ai/` + `.engram/` — repository memory (ai-memory-kit): `.ai/*.md` is the
  authoritative source of truth, `.engram/chunks/` is the derived cache.
- `.gga` / `agents/gga-pi` — symlinks to the shared GGA reviewer profile and
  Pi bridge in sibling `pi-dotenv`.

## Must-not-break

- `.gga` must resolve to the shared reviewer profile
  (`../pi-dotenv/agents/gga-pi/profiles/reviewer.gga`); the pre-commit hook must
  keep calling `agents/gga-pi/run-gga.sh`. Never `--no-verify`.
- Memory suite coherence: facts land in the owning `.ai/` file first, then
  `aimem sync` exports chunks; commit `.ai/` + `.engram/` together.
- Graphify hooks (`post-commit`/`post-checkout`/`post-merge`/`post-rewrite`)
  must coexist with the ai-memory-kit hooks in `post-checkout`/`post-merge`
  (marked blocks, never overwrite the other suite's hook body).
- `graphify-out/` is local and regenerable: never commit it.
- Publication workflow (`.github/workflows/publish.yml`): keep tag == `package.json` version verification, tagged-commit verification, skip-if-already-published on npm, and OIDC trusted publishing (no `NPM_TOKEN` anywhere). A change that weakens tag/version matching or provenance is a defect.
- No OCI publication until product code ships a real image (a placeholder Dockerfile/workflow is speculative functionality).

## JSON

- Every edited `.json` must be valid (parseable). No trailing commas, no stray
  tabs/whitespace glitches.

## Secrets

- No credentials or runtime state committed: `auth.json`, tokens, sessions,
  caches and `*.local` overrides stay git-ignored, never added.

## General

- No dead code, no error hiding (`|| true`) unless explicitly optional + logged.
- Keep diffs small and reviewable (work units under ~400 lines); explain
  non-obvious logic briefly.
- Smallest diff that fully solves the problem; no speculative options or
  "for later" code.
- Behaviour claims come with the command that proves them; state what was NOT
  run.
- Preserve the operator integrations listed above in every change.
