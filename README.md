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
