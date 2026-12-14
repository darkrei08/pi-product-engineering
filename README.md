# pi-product-engineering

APEL is the Agentic Product Engineering Loop: product and engineering
work for the operator's Pi ecosystem. A change moves through seven
lifecycle phases:

1. Discover
2. Define
3. Design
4. Build
5. Verify
6. Launch
7. Learn

VCEL (Visual Closed-Loop Engineering) is APEL's visual engineering
subsystem: Primitive 1 sampler (`scripts/apel/sample.mjs`, pixels to
measured tokens), Primitive 2 grader (`scripts/apel/grade.mjs`,
deterministic hidden checks), Primitive 3 verdict loop
(`skills/apel-verdict-loop/` plus `scripts/apel/verdict-check.mjs`,
independent judge, operator ASK gate, mechanical ledger check), and
the visual evidence contract (`docs/apel/visual-evidence-contract.md`,
pi-data-search is the sole browser boundary). The lifecycle
authorization gate lives in `extensions/apel-lifecycle/index.js`.

Status vocabulary used below and in PRs: IMPLEMENTED (merged code),
TESTED (deterministic suite green), RUNTIME VERIFIED (live-run
evidence, scope-limited), NOT VERIFIED, RELEASED (published),
BLOCKED, NOT RUN (checks not executed, stated per PR).

| Surface | State |
|---|---|
| Lifecycle authorization gate | IMPLEMENTED, TESTED. Historical live PASS scoped to ca9d408 (144-line router, `agent`/`prompt`/`phase` only; live run 230b285a on `opencode-go/iceman-contributor-free`, fixture) does NOT transfer to current HEAD: the #24 gate consumes trusted `ctx.*` capabilities that installed pi-extensible-workflows 6.4.0 does not provide. Current runtime: Discover RUNTIME VERIFIED scoped (live PASS 2026-12-13 on current HEAD, canonical pi-data-search `research_search` via PEW `ctx.tools`, provider donsetch, child `apel-Discover` completed; earlier EXA-credential BLOCKED attempts superseded for this scope). Deterministic suite TESTED. Full lifecycle (Build/Verify/Launch/Learn) and VCEL: NOT VERIFIED. See `docs/apel/capability-matrix.md` and `.ai/decisions/0003-wcb-workflow-capability-bridge.md` |
| VCEL sampler / grader / verdict-check | IMPLEMENTED, TESTED, including installed-chain CI smoke. Real-surface loop: NOT VERIFIED (Round 4 slice #41, gated on an operator-approved surface) |
| Visual evidence contract | IMPLEMENTED (contract + checker enforcement), TESTED |
| Packaging (npm tarball) | TESTED in CI (`check.yml` pack contents + isolated-install smoke). RELEASED: v0.1.1 (npm latest published version is 0.1.1; the GitHub `v0.1.2` release is a Draft, not released). Current `dev` beyond v0.1.1 is NOT RELEASED |
| Publish workflow | IMPLEMENTED: tag==version, deterministic tests + package smoke before publish, fail-closed registry integrity check for already-published versions. Tags/releases are manual maintainer decisions |
| GGA pre-commit gate | IMPLEMENTED (hook, no `--no-verify`). Round 3 receipts: `docs/apel/gga-receipts-r3.md` (includes SKIPPED and NOT VERIFIED items, kept visible for #33) |

- `AGENTS.md` - complete operator directives, agent skills, memory, graphify rules
- `.ai/` - authoritative repository memory (see `.ai/CONTEXT.md`); `.engram/` is its derived cache
- `CONTRIBUTING.md` / `REVIEW_RULES.md` - contribution policy and review rules
- Publication: tag `v<package.json version>` to publish npm (trusted publishing,
  provenance) + GitHub Release. See `.github/workflows/publish.yml`;
  one-time npm Trusted Publisher setup is documented in `.ai/manifest.yml`
  (secrets) and `REVIEW_RULES.md`. No OCI image yet (no runtime ships one).

## Architecture

![pi-product-engineering architecture: AGENTS.md and docs/agents/ set how a change is made, .ai/ holds the authoritative memory and syncs into the committed .engram/chunks/ cache that aimem bootstrap restores into ~/.engram, the GGA pre-commit hook gates the commit, check.yml runs on a pull request or a push to dev, and a v<version> tag makes publish.yml verify it against package.json, run the deterministic tests and package smoke, publish to npm with provenance and create the GitHub Release](docs/archify/pi-product-engineering.svg)

Agent directives, repository memory and the release flow, plus APEL
lifecycle/VCEL code under `scripts/apel/`, `extensions/`, `skills/`
and `test/`.
The diagram follows one change from the directives it is made under, through the memory it updates, to the tag that publishes it.
Only `check.yml` and `publish.yml` run on GitHub runners; the rest is committed repository state or a local tool.
