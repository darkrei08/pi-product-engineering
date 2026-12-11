# Changelog

All notable changes to this project are documented here.
Format follows the sections the publish workflow extracts (`## [x.y.z]` per release).

## [Unreleased]

- APEL grader geometry kinds (#17): `within_bounds`, `min_size` and
  `no_overlap` checks measured against artifact rects and canvas size.
- APEL sampler spot-check (#18): capture output now emits a deterministic
  5-token `spot_check` manifest; `--verify-spotcheck` mode verifies the
  human-filled `human_hex` values against the measured hex.
- APEL gated live e2e test (#19): `test/apel/live-e2e.test.mjs` proves
  `apelLifecycle` execution with a real headless `pi` session; gated behind
  `APEL_LIVE_E2E=1`, skipped by default.

## [0.1.2]

- Publish via GitHub Actions trusted publishing (OIDC) with provenance;
  validates the npm Trusted Publisher configuration.

## [0.1.1]

- First npm publication via GitHub Actions trusted publishing (OIDC, provenance).
- Repository scaffold: agent skills config, ai-memory-kit + Engram suite,
  GGA symlink profile, Graphify hooks, CONTRIBUTING/REVIEW_RULES,
  npm trusted-publishing release workflow.
