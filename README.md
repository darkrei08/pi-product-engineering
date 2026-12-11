# pi-product-engineering

Product and engineering work for the operator's Pi ecosystem.
Scaffolded 2026-12-10; product scope and stack are not defined yet.

- `AGENTS.md` - complete operator directives, agent skills, memory, graphify rules
- `.ai/` - authoritative repository memory (see `.ai/CONTEXT.md`); `.engram/` is its derived cache
- `CONTRIBUTING.md` / `REVIEW_RULES.md` - contribution policy and review rules
- Publication: tag `v<package.json version>` to publish npm (trusted publishing,
  provenance) + GitHub Release. See `.github/workflows/publish.yml`;
  one-time npm Trusted Publisher setup is documented in `.ai/manifest.yml`
  (secrets) and `REVIEW_RULES.md`. No OCI image yet (no runtime ships one).

## Architecture

![pi-product-engineering architecture: AGENTS.md and docs/agents/ set how a change is made, .ai/ holds the authoritative memory and syncs into the committed .engram/chunks/ cache that aimem bootstrap restores into ~/.engram, the GGA pre-commit hook gates the commit, check.yml runs on a pull request or a push to dev, and a v<version> tag makes publish.yml verify it against package.json, publish to npm with provenance and create the GitHub Release](docs/archify/pi-product-engineering.svg)

Agent directives, repository memory and the release flow, plus APEL primitive code under `scripts/`, `extensions/`, `skills/` and `test/` (product scope and stack are still not defined).
The diagram follows one change from the directives it is made under, through the memory it updates, to the tag that publishes it.
Only `check.yml` and `publish.yml` run on GitHub runners; the rest is committed repository state or a local tool.
