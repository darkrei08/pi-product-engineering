# APEL runtime capability matrix (Round 3, issue #32)

Evidence date: 2026-12-13. APEL `dev` baseline `b95d314`; this branch
adds the Wave A adapter. Installed runtime: `pi-extensible-workflows`
6.4.0 (`~/.pi/agent/npm/node_modules/pi-extensible-workflows`, npm
latest 6.4.0). Source checkout `~/git/personale/pi.dev/pi-extensible-workflows`
is workspace 6.3.0 and is NOT the installed runtime; remote `main`
was not assumed equal to either.

## Cross-platform verification (this change)

| Host / image | Command | Exit | Proving output |
| --- | --- | --- | --- |
| Linux herdr 7.0.14-30-pve x86_64 (this machine, Node v22.23.4) | `pnpm install --frozen-lockfile --ignore-scripts && npm test` | 0 | 122 pass / 0 fail / 1 skipped (live) |
| same | `node scripts/apel/preflight.mjs` | 1 (expected: dataSearch NOT VERIFIED zero-model) | basis names canonical `research_search` |
| same | `APEL_LIVE_E2E=1 ... node --test test/apel/live-e2e.test.mjs` | 0 | Discover PASS, trace `/tmp/apel-live-wavee` |
| Debian container `node:22-bookworm-slim` (`docker run --rm -v $PWD:/repo:ro -w /repo`) | `node scripts/apel/preflight.mjs` | 1 (expected NOT VERIFIED) | `dataSearch: NOT VERIFIED ... canonical research_search session path does not need it` |
| Alpine container `node:22-alpine` (same mount form) | `node scripts/apel/preflight.mjs` | 1 (expected NOT VERIFIED) | same NOT VERIFIED line |
| Windows (pwsh / Windows container) | not run | NOT RUN | No Windows host available. Risk: `preflight.mjs` PATH lookup uses `path.delimiter`, PATHEXT-unaware; inferred, not verified. A Windows row is required before claiming Windows support. |

## How this was verified (reproducible probes, zero-model)

1. Historical scope: `git show ca9d408:extensions/apel-lifecycle/index.js`
   is 144 lines and uses only `ctx.phase`, `ctx.agent`, `ctx.prompt`.
   The typed authorization gate landed in `875a6c7` (#24) and grew the
   file to 1,692 lines at `b95d314` (1,920 with the Wave A adapter).
2. Installed PEW 6.4.0 source scan: none of `dataSearch`, `gitSubject`,
   `verifyOwnerDecision`, `verifyLocalCheck`, `verifyGga`,
   `verifyRelease`, `executeRelease`, `restrictPublishCapability`,
   `restrictTestCapability`, `resolvePackageScripts` appears anywhere
   in `src/` or `dist/`.
3. Why: PEW `registry.ts` `invokeFunction` passes a frozen whitelist
   context to registered functions: `run, settings, invoke, agent,
   shell, tools, prompt, parallel, pipeline, withWorktree,
   checkpoint, phase, log, evidence?`. `host-runtime.ts` builds that
   context with a real host `shell` bridge and a `tools` proxy
   (`createWorkflowTools`). Unknown `ctx.agent` option keys (for
   example `publishCapability`) are ignored by PEW validation, so
   they are not enforcement.
4. Zero-model probe (deterministic test): with a native-only ctx,
   `apelLifecycle.run` Discover throws `APEL_NOT_AUTHORIZED`
   (`ctx.dataSearch ... is required`) and the agent is never called.
   See `extensions/apel-lifecycle/apel-capability-adapter.test.mjs`.
5. Doctor: `node scripts/apel/preflight.mjs [--json]` reports the
   same statuses without invoking a model
   (`"modelsInvoked": 0`).
6. Windows: NOT RUN. No Windows host or container is available in
   this environment (host is Linux/WSL, no /mnt/c Windows interop,
   Docker stopped by resource discipline). Preflight PATH lookup is
   deliberately extensionless-only via `path.delimiter` (no win32
   branch): on Windows it may under-report `.exe` providers as
   MISSING, which is fail-safe for a doctor. A real Windows run of
   `node scripts/apel/preflight.mjs` remains to be recorded with
   host, command, and exit code before any Windows claim.

## Status vocabulary

NATIVE = provided by installed PEW. ADAPTABLE = composed APEL-side
from native host channels with real enforcement/verification.
MISSING = absent everywhere; gate fails closed. TESTED = deterministic
tests with stubs pass. RUNTIME VERIFIED = live run on current code
with real capabilities (not stubs). Historical ca9d408 live PASS is
valid only for that commit and scope; it is not inherited.

## Matrix

`agent`, `prompt`, `phase`: NATIVE in PEW 6.4.0 (call sites in
`run()` around the `ctx.agent(ctx.prompt(...))` invocation and
`ctx.phase?.(step)` immediately before it). Contract: journaled host
bridge calls with structural identity. TESTED + historical RUNTIME
VERIFIED at ca9d408 scope only.

| Capability | Gate call sites (current file) | Phases | Functional owner | Registration owner | Installed implementation | Version | Existing equivalent | Invocation contract | Auth | Receipt | Probe result | Class |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `dataSearch` | adapter + Discover gate + research call | Discover | pi-data-search | APEL adapter (this repo) via PEW `tools` bridge; canonical engine in pi-data-search | PRIMARY: native `research_search` tool via `ctx.tools` (remote dev `20b42d2`, `extensions/research.ts`, provider `donsetch` local service). FALLBACK (transitional): `exa`/`web_search` URLs + pi-data-search CLI shaping via `ctx.shell` | pi-data-search dev 1.0.0 (`20b42d2`); installed skill copy is STALE (pre-extension) | same engine: `searchQuery`/`collect` in `skills/pi-data-search/bin/` | `(query) -> {refs, records, failures, provider, source}`; adapter validates record URLs (http/https, no credentials) defensively | operator policy in pi-data-search (env/settings file, never tool args); paid/hosted-keyless off unless operator allows (this host: allowHostedKeyless=true) | canonical records from research_search bundle | unit PASS (stubs incl. negatives); LIVE PASS 2026-12-13 on current HEAD (`feat/apel-wcb-wave-a-recovery` working tree on `3943787`): run trace `/tmp/apel-live-wavee`, 154s, root+child `opencode-go/iceman-contributor-free:low`, child `apel-Discover` completed (workflow host result, toolCallId-correlated), artifact `research-note-fixture-idea-001` with real retrieved evidenceRefs via donsetch. Scope: Discover only | ADAPTABLE + RUNTIME VERIFIED (Discover scope only) |
| `gitSubject` | Launch subject match, Verify pre-agent, post-agent rechecks | Verify, Launch | host Git via APEL adapter | APEL adapter via PEW `shell` | fixed commands `git log -1 --format=%H %s`, `git diff`, `git diff --cached`, `git status --porcelain -uall`, `git ls-files --others -z` for untracked fingerprint | git (host) | none in PEW | `() -> {log, "diff --cached"...}` exactly the shape the gate compares | read-only git in run cwd | subject object compared byte-wise by gate | unit: stub shell; real-shell derivation NOT VERIFIED | ADAPTABLE (TESTED) |
| `resolvePackageScripts` | routing + gate script resolution | all | APEL adapter | trusted extension code | `package.json` read synchronously from `ctx.run.cwd` | repo manifest | none in PEW | `() -> Record<string,string> | undefined`, sync (gate does not await) | trusted local file only; input artifact never consulted | scripts map used by router classification | unit: temp-dir package.json | ADAPTABLE (TESTED) |
| `restrictPublishCapability` | pre-agent every step; Launch grant/revoke around `executeRelease` | all (gate), Launch (grant) | PEW (generic enforcement) | PEW core (darkrei08/pi-extensible-workflows#21) | APEL adapter: Discover-only, wrapped `ctx.agent`/`agent.create` intersecting the caller ceiling with `tools:["read","grep","find","ls"]` and unioning `excludeTools` with `["bash","write","edit"]` (never widening a stricter caller ceiling) | PEW 6.4.0 has the tool-ceiling mechanism, no capability registry | `AgentOptions.tools` / `excludeTools`, agent preparation hooks | `("none") -> boolean`; `("host")` never granted by adapter | host-side only; model cannot widen child tool ceiling in PEW | boolean confirmed before agent starts | unit: options asserted; bypass via nested workflow/child tools NOT VERIFIED | ADAPTABLE for Discover `none` only; otherwise MISSING/BLOCKED |
| `restrictTestCapability` | pre-agent every step; scoped grant at Verify; revoke in finally | all (gate), Verify (scoped) | PEW (generic enforcement) | PEW core (darkrei08/pi-extensible-workflows#21) | same Discover-only tool-ceiling narrowing | PEW 6.4.0 mechanism only | `tools`/`excludeTools` | `("no-production-tests") -> boolean`; `"scoped"` never granted by adapter | host-side only | boolean + revocation confirmation | unit: scoped mode returns false in adapter | ADAPTABLE for Discover only; scoped production tests BLOCKED |
| `verifyOwnerDecision` | relied-upon decisions pre-agent | all steps with relied decisions | operator authorization store (none exists) | PEW generic capability or operator host tooling | none | n/a | none | `(decisions) -> boolean` must confirm against trusted source, never input JSON | must be host/operator authenticated | boolean | probe: absent in PEW 6.4.0 | MISSING |
| `verifyLocalCheck` | Verify bypass pre-agent | Verify | host execution recorder | PEW generic capability | none; adapter must NOT shell-run input-declared commands (model-controlled shell) | n/a | none | `(localCheck) -> boolean` confirming a real executed check (result, evidenceRef, duration) | host recorder identity | boolean | probe: absent | MISSING |
| `verifyGga` | Launch entry + Verify produced artifact | Verify, Launch | GGA / gentle-ai bridge (`agents/gga-pi`) | GGA bridge via PEW generic capability | none in PEW; `gga` CLI exists on this host but receipt confirmation contract is not wired | gga (host) | GGA pre-commit hook receipts (`docs/apel/gga-receipts-r3.md`) | `(artifact) -> boolean` confirming receipt against live GGA run + commit | GGA runner identity | boolean (gate binds commit separately) | probe: absent; receipts per-commit documented for Round 3 history only | MISSING |
| `verifyRelease` | Learn entry; Launch produced record | Launch, Learn | release tooling (npm/GitHub via publish workflow) | host release executor | none in PEW | n/a | `.github/workflows/publish.yml` checks (tag==version, tests, smoke) | `(artifact) -> boolean`: manifest version, checks, artifact proof | maintainer/tag authority | boolean | probe: absent; v0.1.2 is a GitHub Draft, not released | MISSING |
| `executeRelease` | Launch execution after verify | Launch | host release executor | host (maintainer-authorized) | none; adapter never grants `host` publish capability | n/a | publish workflow (tag-triggered, OIDC trusted publishing) | `(record) -> boolean` executes tag/publish host-side | maintainer authorization; no model-held credentials | boolean + registry state | probe: absent; production execution NOT authorized in this work | MISSING |

## Installed vs source vs remote (reconciliation)

- `pi-extensible-workflows`: installed npm 6.4.0 (matches npm latest);
  local source workspace 6.3.0 at `~/git/personale/pi.dev/pi-extensible-workflows`.
  Installed runtime is authoritative for probes.
- `pi-data-search`: not on npm (404). Local repo 1.0.0 at
  `~/git/personale/pi.dev/pi-data-search` (branch
  `feat/standalone-data-search`, ahead 5 / behind 1 at probe time);
  canonical skill copy `~/.agents/skills/pi-data-search/bin/search.mjs`
  is the CLI path the adapter resolves. It is a skill + CLI, not a PEW
  extension: it registers no workflow function and no `ctx.dataSearch`.
- `pi-model-fit`: installed 0.7.0 (local source 0.7.1). `pi-skill-fit`:
  local source 1.1.0, not installed as a Pi package here.
  `pi-ext-roles`: not installed as an npm package in this harness
  (role descriptions arrive via the installed workflows extension).
- `pi-herdr-orchestration`: installed 1.11.1. `gentle-pi`: 5.3.0.
- GGA: `gga` CLI on PATH (`~/.local/bin/gga`); receipts documented in
  `docs/apel/gga-receipts-r3.md`. No PEW bridge registers `verifyGga`.
- ai-memory-kit / Engram: `.ai/` markdown is authoritative;
  `aimem sync` produces `.engram/` chunks. Engram project pinned in
  `.ai/manifest.yml` (`engram_name: pi-product-engineering`).

## Trust boundaries (see ADR 0003 for the decision)

Capabilities originate only from: (1) PEW native host context,
(2) this extension's own host-side code deriving from `ctx.shell` /
`ctx.tools`, or (3) a future PEW generic capability registry with
trusted registration. Model text, workflow input JSON, agent
artifacts, and ledger fields can never manufacture a capability or an
approval: every gate reads capabilities from `ctx` (composed or
native), never from `input`. Fail-closed: absent, incompatible,
unauthorized, or throwing capabilities deny the step before any agent
runs. Scoping: composed restrictions bind only the wrapped
`ctx.agent` call of this `run()` invocation (Discover child tool
ceiling); they do not claim process sandboxing. Bypass surfaces not
yet proven closed: nested workflows, child agents spawning their own
children, inherited credentials in the session environment, and
alternate shell paths from a child that still has a shell tool. Those
remain BLOCKED for steps beyond Discover until PEW enforces scopes at
its execution boundary.

## Maintainability audit (bounded; no refactor in this change)

The 144 -> 1,692 line growth is one commit (`875a6c7`, #24): typed
artifact authorization, command classification, structural artifact
validation, and produced-artifact rechecks. Findings, evidence only:

- Duplicated subject logic: Launch pre-agent, Verify pre-agent, and
  post-agent rechecks re-derive git-subject equality through shared
  helpers (`briefSubjectMatches`, `sameSubDiff`,
  `untrackedFingerprintOf`) but each site re-assembles the comparison.
  Extraction candidate later, only with regression tests; not done here.
- Fragile by necessity: command-string parsing
  (`splitCommandSegments`, `withoutTestSelectionValues`, destination
  classification) is regex/quote-state machinery over untrusted text.
  It fails closed in tests, but any new shell syntax is a bypass-review
  event. Do not generalize it into a shell parser.
- Error codes are consistent (`APEL_NOT_AUTHORIZED`,
  `APEL_INVALID_ARTIFACT`) and asserted across the suite.
- Not deterministically provable from the artifact alone (by design):
  every `verify*` boolean, `executeRelease`, and scoped test
  capability. The gate correctly treats them as host confirmations,
  never shapes. The Wave A adapter does not weaken this: composed
  capabilities are host-derived, and unprovable ones stay absent.

## Maintainability audit update (Wave A recovery, 2026-12-13)

Adapter grew by the canonical research path (~60 lines) plus a
mandatory artifact output contract (prompt instruction +
`outputSchema`); both are in the trusted-authorization/capability
composition seam, not new frameworks. No further extraction was done
concurrently with integration fixes. Remaining noted duplication
(subject equality sites) unchanged.

## Waves

- Wave A (Discover): canonical `research_search` path LIVE PASS 2026-12-13 on current HEAD (see matrix row). Earlier EXA-credential BLOCKED attempts (091c2814/d9d0560e/9f4b4381) are superseded for Discover scope. Preflight still reports `dataSearch: NOT VERIFIED` and `firstExecutablePhase: null` because the doctor cannot probe session tools zero-model; the live PASS is recorded here and in README, not derived by the doctor.
- Wave B (Build/Verify): `gitSubject` derivation helps Verify/Launch
  subject binding, but `verifyLocalCheck`, scoped test capability,
  `verifyGga`, and `verifyOwnerDecision` remain MISSING.
- Wave C (VCEL, #41): unchanged; gated on operator-approved surface.
- Wave D (Launch/Learn): `verifyRelease`/`executeRelease` MISSING;
  production execution remains unexecuted and unauthorized.
