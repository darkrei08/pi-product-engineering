# Conventions

## Code style

- Node >=22, standard library only for the APEL scripts (no new runtime dependencies); ESM modules; deterministic output (sorted checks, fixed key order, no timestamps); named errors (`SpecError`, `UsageError`, `UnsupportedPng`, ...) over silent fallbacks.

## Architecture patterns

- APEL primitives own their seams: `scripts/apel/sample.mjs` (Primitive 1 capture), `scripts/apel/grade.mjs` (Primitive 2 grader) with shared helpers in `scripts/apel/internal/text-png.mjs`, `extensions/apel-lifecycle/index.js` (Section 1 router), `skills/apel-verdict-loop/` (Primitive 3). Record new patterns here (with reasons) as code lands; see `.ai/CONTEXT.md` for structure.

## Testing

- `npm test` runs `node --test` (Node >=22 stdlib only): the APEL suites under `test/apel/` plus the extension tests under `extensions/apel-lifecycle/`. Agents must be able to run it non-interactively.
- `pi-extensible-workflows` is a peer dependency (`^6.4.0`, pinned to the installed version), not a runtime dependency: install it (`pnpm install --ignore-scripts` or `npm install`) before running `npm test`, because the extension tests import it. No lockfile is committed for the peer install.

## Git & delivery

- Branch model: `dev` is the integration branch; feature branches from `dev`, never into `main` directly.
- Remote: `darkrei08/pi-product-engineering` (GitHub, public).
- Review gate: GGA pre-commit hook (`.git/hooks/pre-commit` -> `agents/gga-pi/run-gga.sh`, shared profile via `.gga` symlink). Never `--no-verify`.
- Contribution policy: `CONTRIBUTING.md` (branch from `dev`, `type/short-description`); review rules in `REVIEW_RULES.md`; PR template in `.github/pull_request_template.md`.
- Graphify: git hooks installed (`post-commit`/`post-checkout`/`post-merge`/`post-rewrite`, merge driver registered); `graphify-out/` is git-ignored and regenerable. Hooks coexist with the ai-memory-kit hooks (marked blocks).
- Commit `.ai/` + `.engram/` together with the change they describe (`aimem sync` first).

## Documentation

- Agent-facing config: `docs/agents/*.md` (issue tracker, triage labels, domain docs).
- Persistent memory: this `.ai/` tree; ADRs are immutable once Accepted except the Status/Superseded-by metadata flip when a new ADR supersedes them (body never edited).
