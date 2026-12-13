# APEL Round 3 GGA receipts (R3-07, #28)

Per-commit Guardian Angel receipts for the Round 3 range
`a926dec..66e3088`, plus a fresh GGA review of the combined diff.
Receipts are recorded as found in PR bodies, session records, and
memory search (2026-12-13). A missing record is `NOT VERIFIED`,
never upgraded to PASS. Manual review is never relabeled a GGA PASS.

Gate mechanics: `.git/hooks/pre-commit` carries the GGA block and
delegates to `agents/gga-pi/run-gga.sh run`, which puts the Pi
bridge (`kilo:reviewer-model`, resolved via pi-ext-roles with HA
failover) on PATH. Round 3 work commits were made through that hook
without `--no-verify`; quota failures in the primary models fell
over to `cliproxyapi/gpt-6-sol` in the rounds recorded below.

## Fresh aggregate review (this ticket)

- Command: `agents/gga-pi/run-gga.sh run --pr-mode --diff-only --no-cache`
  with `PR_BASE_BRANCH` pointing at a local ref on `a926dec`
  (temporary, removed after the run; the tracked `.gga` symlink was
  restored unchanged).
- Range: `a926dec...66e3088`, 17 files, +3602/-228.
- Provider: `kilo:reviewer-model`. Physical model: not named in the
  output (no failover lines emitted): `NOT VERIFIED`.
- Result: exit 0, `STATUS: PASSED`: "No violations found in the changed
  files; all files conform to the coding standards." (English translation
  of the Italian output, kept in the run log verbatim; static review
  only, runtime behavior not proven by it).

## Per-commit receipts (work commits only)

| Commit | PR | Receipt | Provider / final model | Evidence |
|---|---|---|---|---|
| `473753c` | #34 | PASS (after 2 FAIL rounds fixed) | kilo failover -> `cliproxyapi/gpt-6-sol` | PR #34 body |
| `dbdebdb` | #35 | SKIPPED: no matching files (test excluded by profile) | n/a | PR #35 body |
| `875a6c7` | #36 | FAIL rounds, superseded by `535b40b` on same branch | kilo failover chain | PR #36 history; memory obs-4393c719b232988b |
| `535b40b` | #36 | PASS | -> `cliproxyapi/gpt-6-sol` | memory obs-4393c719b232988b |
| `e509eb6` | #37 | NOT VERIFIED: no receipt found | n/a | PR #37 body/comments + memory search 2026-12-13 |
| `cbcfbfd` | #38 | NOT VERIFIED: no receipt found | n/a | PR #38 body/comments + memory search 2026-12-13 |
| `b9a4e09` | #39 | PASS | deepseek-v4-pro quota -> gemini-4-hydrogen-xhigh quota -> `cliproxyapi/gpt-6-sol` | workflow run f5e98fb5 output (commit session) |

Merge commits (`a1a8142`, `ca9d408`, `b6dbabd`, `1a6b7df`, `8ec35a8`,
`66e3088`) are not hook-reviewed (GitHub merges); they are covered
by CI on `dev` after each merge and by the aggregate review above.

## Skipped / unverified gates (visible by design)

- `dbdebdb` (PR #35): SKIPPED, no files matched the review profile.
  The commit was not claimed as GGA PASS anywhere.
- `e509eb6` (PR #37) and `cbcfbfd` (PR #38): no GGA receipt located.
  Their content is covered by the fresh aggregate PASS above, which
  does not retroactively become their per-commit receipt.

## Acceptance check (#28)

- Per-commit PASS/FAIL/SKIPPED/BLOCKED with provider+model: table
  above (FAIL only as superseded initial rounds on PR #36; no
  BLOCKED receipts found).
- GGA run on combined Round 3 changes with authorized provider:
  aggregate review PASS, `kilo:reviewer-model`, exit 0.
- Skipped gates visible in final report: `dbdebdb` SKIPPED and the
  two NOT VERIFIED receipts are carried into R3-12 (#33).
