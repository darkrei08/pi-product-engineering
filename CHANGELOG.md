# Changelog

All notable changes to this project are documented here.
Format follows the sections the publish workflow extracts (`## [x.y.z]` per release).

## [Unreleased]

- Round 3 runtime integrity (issues #22-#31): packaging ships `scripts/apel`,
  `docs/apel`, NOTICES and LICENSE; deterministic lifecycle gate with frozen
  contracts for all seven phases; Discover live E2E hardened and runtime
  verified on `opencode-go/iceman-contributor-free` (fixture scope only);
  canonical-owner audit (no duplicated router/memory/browser/GGA);
  Primitive 3 verdict-loop enforcement (`scripts/apel/verdict-check.mjs`);
  visual evidence contract with tamper-evident sampler bindings; GGA receipt
  ledger (`docs/apel/gga-receipts-r3.md`, SKIPPED/NOT VERIFIED items kept
  visible); blocking isolated-install package smoke in CI (`check.yml`).
- Round 4 planning (#41): APEL Closed-Loop Visual Engineering milestone on
  `dev` (#41 is planning-closed; the real-surface vertical slice remains
  gated on an operator-approved surface, not yet runtime verified).
- Publish gate: `publish.yml` now runs the deterministic test suite and the
  isolated package smoke before publishing, and fails closed when a version
  already on npm has different package contents (registry shasum vs locally
  packed tarball) instead of silently authorizing a GitHub Release.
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
  validates the npm Trusted Publisher configuration. (GitHub release for
  v0.1.2 is a Draft; npm latest published version remains 0.1.1.)

## [0.1.1]

- First npm publication via GitHub Actions trusted publishing (OIDC, provenance).
- Repository scaffold: agent skills config, ai-memory-kit + Engram suite,
  GGA symlink profile, Graphify hooks, CONTRIBUTING/REVIEW_RULES,
  npm trusted-publishing release workflow.
