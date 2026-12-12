# APEL canonical-owner audit (R3-04, #25)

Baseline: dev `b6dbabd` (PR #36 merged). Question: does APEL stay a thin
consumer of the canonical Pi capabilities, or does it re-implement a
selector, memory store, browser, model picker, or runtime of its own?

Answer: APEL runtime code (`extensions/apel-lifecycle/index.js`,
`scripts/apel/`) contains no selector, no memory database, no browser
automation, and no model pinning. Delegation flows through the trusted
host `ctx` channel; the two owned primitives (capture sampler,
deterministic grader) are measurement code with upstream attribution
retained in `scripts/apel/NOTICES.md`, not competing runtimes.

## Capability table

| Capability | Canonical owner | APEL call site | Verified evidence | Duplication / gap |
|---|---|---|---|---|
| Research + browser capture | pi-data-search (`~/.agents/skills/pi-data-search`) | `ctx.dataSearch` required before Discover runs (`index.js` Discover gate); verdict-loop skill names pi-data-search the sole browser boundary | Skill installed locally; `test/apel/verdict-loop-structure.test.mjs` asserts sole-browser-boundary + no runtime installs; R3-02 live run passed through it (PR #35) | None. No browser code in repo. |
| Agent execution / workflow runtime | pi-extensible-workflows (peerDependency `^6.4.0`, installed 6.4.0) | `ctx.agent`, `ctx.phase`, `ctx.prompt`; `workflow_catalog()` registration | Isolated suite test 14 (catalog registration) passes; dev CI Check green incl. install + tests (run 49036994585) | None. Gate consumes host channel only. |
| Roles + tool permissions | pi-ext-roles (`@piewf/pi-ext-roles` 0.2.1, installed via git) | Agent options pass `publishCapability` / `testCapability` through; no role definitions in this repo | Installed package present under Pi agent git/npm stores | Verdict-loop judge read-only is prose today -> enforcement tracked as R3-05 (#26), not duplication. |
| Skill selection | pi-skill-fit (`~/.agents/skills/pi-skill-fit`) | None | Skill installed; grep of `extensions/`, `scripts/`, `test/` finds no selector/ranking code in APEL | None. |
| Model selection / fit | pi-model-fit (`~/.agents/skills/pi-model-fit`) | None (no `model:` in agent options); live-e2e preflight cites pi-model-fit probe | Skill installed; R3-02 live run selected `opencode-go/iceman-contributor-free` by discovery (PR #35) | None. |
| Pane / worktree orchestration | pi-herdr-orchestration (installed 1.11.1) | None in runtime code (development process only) | Installed package present | None. |
| Persistent memory | Engram + `.ai/` via ai-memory-kit (`aimem sync`, `engram_name: pi-product-engineering` pinned in `.ai/manifest.yml`) | Verdict-loop skill: facts land in owning `.ai/` file first, then `aimem sync`; no DB code | `aimem` + `engram` binaries present; `.engram/chunks/` committed; grep finds no sqlite/localStorage/indexedDB in APEL code | Iteration-state binding is prose -> R3-05 (#26). |
| Code review gate (GGA) | GGA pre-commit hook (`agents/gga-pi/run-gga.sh` or `gga`) | Launch requires `ctx.verifyGga` receipt confirmation; commits gated by hook | Hook executed on every Round 3 commit; PASSED on `535b40b` (failover model `gpt-6-sol`); never `--no-verify` | None. Receipt is trusted-channel only, never artifact-claimed. |
| Package publishing | npm trusted publishing (`.github/workflows/publish.yml`, OIDC, no token) | Release execution is host-side (`ctx.executeRelease`) | Workflow present; package smoke test in CI tarball step | None. |
| Capture sampler (APEL Primitive 1) | APEL-owned: `scripts/apel/sample.mjs` (Node rewrite adapted from MIT upstream, pinned in NOTICES.md) | Measures caller-supplied rects in PPM/PNG files; no capture itself | `test/apel/` sampler tests pass in CI | Owned primitive, not a browser. No canonical Pi package exists upstream for this measurement; attribution retained. |
| Deterministic grader (APEL Primitive 2) | APEL-owned: `scripts/apel/grade.mjs` (pattern adapted from MIT AgentsORG bench graders, pinned in NOTICES.md + `docs/apel/design-primitives.md`) | Named machine-checkable checks; thresholds hidden from builder | `test/apel/grade` tests pass in CI (contrast 5.17 fixture, byte-deterministic reports) | Owned primitive. |
| Verdict loop (APEL Primitive 3) | APEL-owned skill: `skills/apel-verdict-loop` (adapted from MIT design-review/design-loop, pinned in NOTICES.md) | Procedural judge/ASK/cap rules | `verdict-loop-structure.test.mjs` passes in CI | Enforcement gap only: rules are prose -> R3-05 (#26) binds them to workflow boundaries. |

## Duplication verdict

- Removed: nothing. No second selector, memory store, browser, model
  picker, or workflow runtime exists in APEL code to remove.
- Ticketed: the two real gaps are APEL-side contracts, already ticketed
  in this milestone: verdict-loop enforcement (#26, R3-05) and the
  visual evidence contract (#27, R3-06). No upstream issue is needed
  from this audit. Distinguish consumed from merely available:
  consumed by APEL runtime are pi-data-search, pi-extensible-workflows,
  Engram+.ai, and GGA; available locally but deliberately not consumed
  by APEL runtime are pi-skill-fit, pi-model-fit, and
  pi-herdr-orchestration (selection and orchestration are
  operator/dev-loop capabilities, and the runtime pins no model and
  selects no skill). No canonical capability is missing, so there is
  no missing-capability gap to file upstream (R3-11 #32 condition:
  empty valid if none).

## Evidence commands

- `grep -o "ctx\.[a-zA-Z]*" extensions/apel-lifecycle/index.js | sort -u`
  lists every `ctx.*` reference in the gate module; the module's only
  exports are `authorizeApel`, `routeApel`, `apelLifecycle`, and the
  default extension entry, and `package.json` registers no other
  runtime entry point. Within that inventoried surface, delegation is
  the trusted ctx channel only.
- `ls ~/.agents/skills` -> pi-data-search, pi-skill-fit, pi-model-fit,
  pi-herdr-orchestrator present; pi-extensible-workflows 6.4.0 and
  pi-herdr-orchestration 1.11.1 installed; pi-ext-roles present via git.
- `npm test` in CI (dev run 49036994585): install + full suite +
  tarball verification green. Local full-suite run NOT RUN in the
  audit worktree (no `node_modules`; npm install blocked by local
  pnpm policy); CI evidence above stands in its place.
