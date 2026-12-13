---
name: apel-verdict-loop
description: "Use when verifying a rendered UI against live references with APEL Primitive 3: fresh-context read-only judge lenses, deterministic grader evidence, an ASK gate before fixes, and a binary verdict. Not for capture sampling (Primitive 1) or grading alone (Primitive 2)."
---

# APEL verdict loop (Primitive 3)

Procedure only. The machine-checkable parts already exist as scripts;
this skill sequences them without builder and judge sharing context.

## Boundaries

- For capturing or inspecting the target inside this loop, pi-data-search
  is the sole browser boundary. Never use another browser automation
  surface (no agent-browser, Playwright, headless Chrome) for the target.
  Outside the loop, the general research routing stays in force (`gh` for
  GitHub state, BrowserOS neo for pages behind a login, `firecrawl-local`
  for public pages, `exa`/`web_search` for discovery); it does not license
  another browser surface for the target.
- Runtime installs are forbidden at loop time: no `curl|bash`, no `npx`
  fetches, no clone-on-demand. Anything needed must already be pinned
  and installed through the normal operator-approved path before the
  loop starts. If a precondition is missing, stop and say so.
- Judge lenses are read-only. Only the builder role edits files.

## Inputs and context pack

Build the context pack once per loop, before any judging:

1. Target artifact (rendered UI / source files).
2. Live references chosen by the operator.
3. Own design-system tokens.
4. Primitive 1 capture, when measured tokens are needed:
   resolve `scripts/apel/` relative to the pi-product-engineering package
   root that contains this skill (the parent of `skills/`), never relative
   to the current working directory. Set `$APEL_PKG` to that package root.
   `node "$APEL_PKG/scripts/apel/sample.mjs" <image> <spec.json>` produces
   per-control measured tokens (`source: screenshot`) plus a deterministic
   5-token `spot_check` manifest; inferred tokens stay listed separately
   and are never presented as measured. A human sets each entry's
   `human_hex` from the screenshot (sampler emits `null`); then
   `node "$APEL_PKG/scripts/apel/sample.mjs" --verify-spotcheck <annotated-capture.json>`
   verifies the annotations (exit 0 pass / 1 fail / 2 malformed).
5. Primitive 2 grader report:
   `node "$APEL_PKG/scripts/apel/grade.mjs" --spec <grader.json> --artifact <artifact.json> --out <report.json>`
   (exit 0 pass / 1 fail / 2 usage error).

Lenses read the pack; they do not re-gather context divergently. The
grader bar stays hidden from the builder: the builder receives only
failing check names needed to correct, never thresholds to game.

If any required evidence is missing (no screenshot/capture, no grader
run, or a stale reference), the verdict is `NOT VERIFIED`. Missing
evidence never passes silently and never upgrades to pass.

## Judge lane (fresh context)

1. Run judge lenses read-only in a fresh context that never saw the
   build conversation: via the `workflow` tool with pi-ext-roles roles
   only when the operator explicitly requests delegation. Inline lenses
   share the build conversation and are NOT fresh-context judges: label
   them inline, never claim isolation, and stop rather than present an
   inline pass as a fresh-context verdict (subagent delegation from
   gentle-pi is disabled in this installation).
2. Each lens reports blocking findings only, with stable finding IDs
   that keep the same ID across rounds for the same defect.
3. When the operator explicitly requests ledger persistence, record
   findings in the issue ledger, P0 (blocking) to P3 (cosmetic), in
   Engram + `.ai/`. Read `.ai/manifest.yml` before any Engram write or
   recall (pinned `engram_name`); land facts in the owning `.ai/` file
   first, then propagate with `aimem sync`. Iteration state lives there
   only; do not introduce a second JSON state system or state file.
   In a review-only request, report findings without writing state.

## ASK gate

Before any fix is applied, present the proposed fix set and stop at
the ASK gate: the user confirms the fix set (multi-select). No silent
self-approval loop: the builder never approves its own fixes, and no
edit happens before confirmation.

## Fix rounds

- One objective per iteration; fix only the confirmed set.
- Hard cap of 3 fix rounds per loop (max 3 fix rounds). At the cap,
  stop and report the ledger as-is.
- Anti-thrash: stop after 2 consecutive non-improving iterations (the
  ledger does not improve). Report as-is; do not keep iterating.
- Regression check against the last accepted state before accepting
  new work each round.

## Verdict artifact

Write a three-state, machine-readable verdict artifact per round and at
loop end (two outcomes plus the no-evidence state), e.g. `{verdict: "pass"|"fail"|"NOT VERIFIED", blocking: [<findingIds>], rounds: <n>}`:

- `pass` only when no blocking findings remain and grader/capture
  evidence is present and current.
- `fail` when blocking findings remain, including when the loop stops at the 3-round cap or the anti-thrash stop with evidence present.
- `NOT VERIFIED` only when required evidence is missing (no capture, no grader run, stale reference).

State the NOT VERIFIED reasons explicitly in the artifact/ledger.

Mechanical boundary check (R3-05): record the loop as a ledger
artifact (judge declaration, one operator ASK confirmation per
round, per-round iteration snapshots, blocking IDs, capture+grader
evidence files with sha256 hashes and timestamps) and run
`node "$APEL_PKG/scripts/apel/verdict-check.mjs" --ledger <ledger.json> --out <report.json>`
(exit 0 pass / 1 fail, NOT VERIFIED, or blocked / 2 malformed).
The checker recomputes the verdict and never trusts the claimed one:
judge mutations, a missing per-round operator ASK confirmation,
rounds over the cap, any two consecutive non-improving iterations,
and missing, unhashed, digest-mismatched, or stale evidence each
block mechanically (evidence files are digest-verified, freshness
uses file mtime against the real clock, and a pass requires a
passing grader report for the ledger taskId). Trust boundary: the
standalone checker enforces presence, order, consistency, digests,
and file times on the ledger artifact; operator identity and
declared timestamps are attestations that hosted runs must supply
through the trusted host channel, never from builder artifacts. The ledger is
a caller-provided evidence input like a grader spec; persistence
stays in Engram + `.ai/` as above, no second state system.

## Out of scope

- Executing this loop is not part of delivering this skill; without a
  real product target, no live verdict is claimed.
- Capture/grader changes (Primitives 1-2 own those scripts).
  The verdict checker is Primitive 3's boundary validator, not a
  capture or grader change.
- Any runtime install, competing browser boundary, or second state
  system.

## Sources

- AgentsORG/design-engineering@a79af5c5161dfa36a5cf2ab6423528936bc76df3,
  MIT plus upstream Apache-2.0 notices; retain both.
- davidgarciagordo/design-review@1db8af8d67a7bdf65a2ca1ace39e81fe50a4409a,
  MIT plus upstream attribution; retain both. The attribution travels
  with copies or substantial portions of the adapted material.
- rithvikx/design-loop@15c420009ffdc79792f0ffde3ab8c7a4aaa51e89, MIT.
