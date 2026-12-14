# 0003 - Workflow Capability Bridge: compose in APEL now, generic registry upstream

- **Status:** Accepted
- **Date:** 2026-12-13
- **Supersedes:** -
- **Superseded-by:** -

## Context

The APEL lifecycle gate (`extensions/apel-lifecycle/index.js`, #24)
consumes ten trusted `ctx.*` capabilities. Installed
`pi-extensible-workflows` 6.4.0 provides none of them: registered
functions receive a frozen native-only context (`agent`, `shell`,
`tools`, `prompt`, `phase`, `parallel`, `pipeline`, `withWorktree`,
`checkpoint`, `invoke`, `run`, `settings`, optional `evidence`).
Evidence and per-capability classification:
`docs/apel/capability-matrix.md` (#32). The historical live E2E PASS
(ca9d408, 144-line router using only `agent`/`prompt`/`phase`) does
not transfer to current HEAD.

## Options considered

- A. APEL-specific `ctx.*` methods inside PEW core. Rejected: couples
  the generic workflow runtime to one product's lifecycle; no
  architectural reason found in PEW source that requires it.
- B. Existing PEW mechanisms only, no adapter code. Partially true:
  `ctx.shell`, `ctx.tools`, `ctx.invoke`, agent `tools`/`excludeTools`
  ceilings, preparation/setup hooks, and model aliases exist. But
  nothing presents them as the typed capabilities the gate consumes,
  and unknown agent options (for example `publishCapability`) are
  ignored, not enforced. Insufficient alone; it is the substrate.
- C. Generic typed capability registration/discovery in PEW with
  provider-owned implementations. Correct long-term owner for
  cross-workflow capabilities (registration provenance, scoping to
  run/worktree/session/action, receipts, revocation). Filed upstream as
darkrei08/pi-extensible-workflows#21; APEL does not fork PEW for it.
- D. Thin APEL-side composition adapter using existing supported APIs
  (chosen for Wave A). Trusted extension code derives missing
  capabilities from native host channels only where derivation is
  real enforcement or verification (fixed-command git subject,
  host-tool discovery + pi-data-search CLI records, on-disk manifest
  scripts, Discover-only child tool-ceiling narrowing). Everything
  else stays absent and fail-closed.
- E. Separate middleware/service/daemon. Rejected: new persistent
  service and repository for a composition problem.

## Decision

1. Ship D now, bounded to Wave A (Discover) plus read-only
   derivations (`gitSubject`, `resolvePackageScripts`) that cannot
   widen permissions.
2. Pursue C upstream in PEW: a generic capability registry where
   providers register typed capabilities from trusted host-side
   paths, PEW scopes and exposes them to workflow functions, and
   invocation produces execution receipts. APEL consumes C when it
   lands; until then D fills only the Discover frontier.
3. Reject A and E.

## Trust contract (minimum, applies to D today and C upstream)

1. Declaration: a capability has a name, owner, version, and typed
   contract; declaration alone grants nothing.
2. Trusted registration: only host-side code (installed extension
   module or PEW host) can register. Model output, workflow input
   JSON, artifacts, and ledger fields never register anything.
3. Discovery: a workflow sees only capabilities registered for its
   run; absence is reported, never synthesized from input.
4. Typed invocation: fixed contracts; input-derived values are
   validated (for example URLs must be http/https before any shell
   use) and never interpolated unescaped into shell commands.
5. Authorization: capabilities are scoped to workflow, worktree,
   session, action, and execution identity. A model cannot grant
   itself permissions (the adapter never grants publish `host` or
   scoped production tests).
6. Execution receipt: the host records what ran (journaled PEW
   shell/tool/agent calls; boolean gate confirmations are not
   receipts by themselves).
7. Revocation/scoped lifetime: restrictions applied before a child
   runs and revocations confirmed after; unconfirmed revocation
   denies further runs.
8. Failure classification: missing, incompatible, unauthorized,
   stale, or unavailable capabilities all fail closed with the
   existing `APEL_NOT_AUTHORIZED` / `APEL_INVALID_ARTIFACT` codes.

Enforcement honesty: option-key metadata is not enforcement. The
adapter's Discover restriction is real only as a PEW tool-ceiling
narrowing (child has no shell/write tools). Nested workflows, child
agents with their own children, inherited credentials, and alternate
execution paths are not proven closed; claiming sandboxing there
would be false. Those steps stay BLOCKED until PEW enforces scopes
at its execution boundary (option C upstream ticket darkrei08/pi-extensible-workflows#21).

## Canonical ownership

- PEW: generic execution, capability registration/discovery/scoping
  (option C ticket in darkrei08/pi-extensible-workflows).
- pi-data-search: research evidence. Wave A consumes its CLI through
  host shell; upstream ticket darkrei08/pi-data-search#38 asks for a stable programmatic surface
  (PEW workflow function or documented CLI contract) so discovery +
  shaping stop depending on env/path resolution.
- Git subject: host Git through fixed shell commands (APEL adapter).
- GGA receipts: GGA/gentle-ai bridge (`verifyGga` stays MISSING until
  a host bridge confirms receipts; per-commit receipts in
  `docs/apel/gga-receipts-r3.md` are history, not runtime proof).
- Owner decisions: operator authorization (no trusted store exists;
  `verifyOwnerDecision` stays MISSING, fail-closed when relied upon).
- Release verify/execute: maintainer-authorized host release tooling
  (publish workflow); never model-held credentials, never executed
  from APEL in this work.
- APEL: product lifecycle contracts and when capabilities are
  required. The gate logic itself is unchanged by the adapter.

## Update 2026-12-13 (Wave A recovery)

Option D shipped with the canonical interface (approach A from the
pi-data-search#38 reassessment): APEL calls the native
`research_search` tool through PEW `ctx.tools`; pi-data-search owns
discovery, routing, budgets, and evidence. The EXA-to-CLI path is
fallback-only (transitional). Live Discover PASS on current HEAD
(evidence in `docs/apel/capability-matrix.md`); this verifies
Discover scope only. Wave B/C/D capabilities remain MISSING/BLOCKED
with the owners above; PEW#21 remains the generic-registry frontier.

## Consequences

Discover becomes runtime-reachable on current HEAD once a live run
proves the composed path (PASSED 2026-12-13; deterministic tests are TESTED).
Verify/Launch/Learn stay blocked for honest
reasons with named owners. No PEW fork, no new service, no new
repository, no duplicate selector or browser runtime.
