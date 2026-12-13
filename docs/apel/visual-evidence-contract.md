# APEL visual evidence contract (R3-06, #27)

This contract defines what APEL receives from pi-data-search (the sole
browser boundary, per `skills/apel-verdict-loop/SKILL.md` and
`docs/apel/canonical-owner-audit.md`) before Primitive 1 sampling,
Primitive 2 grading, or Primitive 3 judging may credit any evidence.
No new browser surface is introduced; APEL consumes files and
metadata, it never drives a browser itself.

## Evidence bundle

One bundle per credited round (entries carry `round`; a missing
round means the final round), delivered as files beside the verdict
ledger (the same containment verdict-check enforces). verdict-check
requires and verifies a bundle for every credited round, each
against that round's appliedAt:

| Field | Source | Required | Notes |
|---|---|---|---|
| `capture.ref` | pi-data-search | yes | Screenshot/capture file path, relative to the ledger directory; refs escaping the directory (lexical or via symlink) are rejected. |
| `capture.hash` | computed over the file | yes | `sha256:<64 hex>` of the actual capture bytes; verdict-check recomputes it. |
| `capture.capturedAt`, `artifact.capturedAt`, `spec.capturedAt`, `grader.capturedAt` | producer attestation | yes, on every bundle entry | Strict ISO timestamp (real calendar date), not in the future, and not before the appliedAt of the round the entry evidences. Missing or invalid `capturedAt` on any of the four entries yields `EVIDENCE_UNDATED` (NOT VERIFIED). |
| `capture.viewport` | pi-data-search | yes | `{width, height, deviceScaleFactor}` positive numbers. Missing or invalid viewport yields `EVIDENCE_UNVIEWPORTED` (NOT VERIFIED). |
| `grader.ref` / `grader.hash` | Primitive 2 run | yes | Grader report file (`grade.mjs --out`); digest-verified the same way. |
| `grader.task_id` | inside the report | yes | Must equal the ledger `taskId`; a malformed or foreign report is NOT VERIFIED, a valid failing report is `fail`. |
| `artifact.ref` / `artifact.hash` | sampler output artifact | yes | The graded artifact file (measured controls + rects). The grader report carries `artifact_sha256` (grade.mjs hashes the exact artifact bytes it graded, single read); verdict-check requires it to equal this bundle artifact's digest. |
| `spec.ref` / `spec.hash` | grader spec (hidden bar, operator-held) | yes | The exact grader spec file. verdict-check re-runs `grade.mjs` over this bundle's digest-verified spec + artifact and requires a byte-identical report; a hand-built report cannot pass this binding. |
| Geometry + measured tokens | Primitive 1 sampler | yes when tokens are claimed | Per-control median colors measured from the capture pixels over caller-supplied rects (`source: "screenshot"`); `source: "inferred"` tokens are never presented as measured. Geometry checks read rect objects measured/declared over the rendered artifact, never model-invented numbers. |

Freshness checks are coherence checks, not capture attestation:
verdict-check compares each evidence file's mtime against the real
clock (default max age 24h, `--max-age-hours` override) and requires
both mtime and the declared `capturedAt` to postdate the last fix
round. A non-final round's bundle must sit inside its own fix
window: both timestamps postdate that round's `appliedAt` and
precede the next round's `appliedAt` (`EVIDENCE_AFTER_NEXT_FIX`
otherwise), so later evidence cannot be credited to an earlier
round. Mtime and `capturedAt` are locally settable, so they prove
consistency of the bundle, not the true capture instant; capture
attestation stays with the trusted host channel (see Boundaries).
Stale-looking, future-dated, digest-mismatched, or missing evidence
is `NOT VERIFIED`, never pass. The grader report itself stays
byte-deterministic (no embedded timestamps, mirroring `grade.mjs`);
provenance lives in the evidence entries (hash + mtime + viewport)
bound to the ledger.

Sensitive screenshots stay local: bundles are files on the operator
machine; nothing in this contract sends captures to a provider.
Grader thresholds stay hidden from the builder (Primitive 2 policy);
the bundle carries refs and verdicts, not thresholds.

## Chain (proven by fixture)

`test/apel/visual-evidence.test.mjs` exercises the whole chain in a
temp directory:

1. Synthetic PPM capture (100x80, known button/input rects and colors).
2. `scripts/apel/sample.mjs` measures per-control tokens from the
   pixels (`#2563EB` button, source `screenshot`).
3. Artifact JSON carries measured controls + rendered rects + canvas size.
4. `scripts/apel/grade.mjs` grades named checks (token equality,
   contrast, bounds, min-size, overlap) -> pass report bound to
   `task_id: apel/visual-evidence-fixture`.
5. `scripts/apel/verdict-check.mjs` validates the ledger whose
   evidence entries carry the capture/artifact/spec/grader hashes,
   timestamps, and viewport; it re-runs the grader (byte-identical
   report required) and re-samples the capture over the artifact
   rects (measured screenshot tokens must match) -> pass.
6. Negative cases: backdated capture mtime -> `NOT VERIFIED`
   (`EVIDENCE_STALE:capture`); tampered capture byte ->
   `EVIDENCE_HASH_MISMATCH:capture`.

## Browser inventory (installed adapters, 2026-12-12)

Source: local inventory commands on this machine.

- `~/.agents/skills/pi-data-search` : canonical APEL boundary (skill + bin + references). Consumed.
- `~/.agents/skills/browseros-neo` : general routing for pages behind a login (outside the loop; does not license a second loop browser).
- `~/.pi/agent/npm/node_modules` contains `puppeteer-core` / `@puppeteer` (tooling transitive surface, not an APEL loop call site; APEL code references no browser automation).
- No Playwright or Lightpanda package installed.

APEL runtime call sites referencing browsers: none. The only
boundary name in APEL code and skill prose is pi-data-search,
enforced by `test/apel/verdict-loop-structure.test.mjs`
(sole-browser-boundary test).

## Boundaries

- No new browser, no sensitive screenshot to unauthorized providers.
- Geometry/tokens are measured (Primitive 1) or declared over the
  rendered artifact; the judge never credits model-asserted numbers.
  Control rects are declared by pi-data-search, the trusted browser
  boundary that produced the capture; verdict-check binds each
  graded rect to the exact rect sampled for that control id and
  measures the pixels inside it. DOM truth of a rect cannot be
  re-derived from pixels alone, so rect attestation stays with the
  trusted channel (the same trust posture as `capturedAt`); what
  the checker proves is rect-to-measurement consistency, never
  model-invented geometry.
  Every artifact control must be sampler-measured
  (`source: "screenshot"`) and verdict-check re-samples the capture
  to prove it; `inferred` tokens are not credited. Grader
  `present`/`absent` checks read spec-relative files outside the
  bundle, so visual-evidence verdicts never credit them.
- Operator identity and declared timestamps remain attestations the
  host supplies through the trusted channel in hosted runs (see the
  trust-boundary note in `scripts/apel/verdict-check.mjs`).
