# Migration handoff: emergency consolidation

Generated: 2026-12-16. Machine: this host (Debian, node v22.23.4, npm 12.2.3, bun 1.4.4).

**Verdict: PARTIALLY READY.** Every local commit, stash, working-tree change and index-only
change found on this host is represented by a remote branch ref, or is listed below as a
machine-local artifact (bundles, credential files, excluded paths).
Four items still depend on this machine and need an operator action. The Pi live
configuration directory (`/root/.pi/agent`) is reproducible with `./setup_env.sh --setup`
plus re-provisioning of the credential files listed below. The OpenCode Go authentication
state cannot be reproduced from any repository: it needs a fresh login by the operator, and
no migration was attempted here. The Dockhand bundle
(`/root/backups/bundles/dockhand-20261216.bundle`) must be copied to the new host by hand,
because its push was rejected and it is not recoverable from a remote. Local modifications
to paths excluded from snapshots exist only in this host's working tree and are likewise
operator-copied, never published.

The inventory below was read from the remotes with `git ls-remote` at the `generated_at`
instant recorded in the manifest (local time, the same timezone as the ref names).

`RECOVERY-MANIFEST.json` in this directory is the machine-readable inventory
(per-repository `prestaged/*` refs with exact SHAs, preserved stashes, snapshot branches,
recovery commands, excluded credential paths and security findings).

## What was preserved

Preservation used only non-destructive Git operations: `git push` of existing commits,
`git stash create` (which builds a stash commit without touching HEAD, index or worktree),
temporary-index snapshot commits (`GIT_INDEX_FILE` + `read-tree` + `add -A` + `write-tree`),
and `git update-ref` for local bookkeeping. No reset, no clean, no branch deletion, no
history rewrite, no force push.

| Category | Count | Where it lives |
| --- | --- | --- |
| Unpushed branch tips | 22 (herdr) + 13 (main clones) | `prestaged/recovery/<repo>-<ts>`, or the original branch when the push was fast-forward |
| Tracked-change snapshots (`stash create`) | 11 | `prestaged/snapshot/<repo>-<ts>` |
| Untracked-file snapshots (filtered) | 18 | `prestaged/untracked/<repo>-<ts>` |
| Dirty herdr worktrees (tracked + non-ignored untracked) | 50 | `prestaged/worktree/<worktree>-<ts>` |
| Stashes | 19 | `prestaged/stash/<repo>-<index>-<ts>` |
| Snapshot pass at 16:30-16:55 | 75 more worktrees | `prestaged/worktree/*` |
| Index snapshots | 7 worktrees whose index held content not present on disk | `prestaged/index/*` |
| Total remote `prestaged/*` refs | 336 across 29 repositories | see the manifest |

Verification: 83 recorded snapshot refs were joined against `git ls-remote` output, and
**0 mismatched**. Every push in the first two passes reported exit 0; the final pass pushed
75 worktrees and left exactly one local-only (`dockhand`, third-party remote).

Other Pi/Herdr sessions were active during this pass and continue to produce work, so
`worktrees_still_dirty_on_disk` in the manifest lists worktrees that may have changed after
the snapshot. `/root/backups/preserve-worktrees.sh` (kept outside the repository) re-runs the same
non-destructive pass; run it immediately before shutdown to capture the final state. See
"Re-running preservation" for its behaviour and limits. One such worktree,
`/root/.herdr/worktrees/pi-model-fit/dev`, is already clean: a concurrent session committed
its work as `16717c3531f9` and pushed it to `origin/dev`.

## Repository state

- This repository (`darkrei08/pi-product-engineering`), branch `dev`, was clean at
  `e09c1035df4e` and is the baseline for the consolidation branch
  `prestaged/dev-20261216-160000`.
- `darkrei08/pi-extensible-workflows`: PR #25 (`fix/pew20-dependency-audit-drift`) is open,
  mergeable, with the `check` job failing; its working tree (RCE-03 + scheduler work) is
  preserved as `prestaged/snapshot/pi-extensible-workflows--20261216-154500`.
- `darkrei08/pi-dotenv`: branch `fix/pi-startup-recovery` in
  `/root/git/personale/pi.dev/pi-dotenv-worktrees/pi-startup-recovery` holds a staged
  candidate (HA source migration, extension-pack fork preservation, pi-atelier sync).
  Preserved as `prestaged/worktree/pi-startup-recovery-20261216-160000` (ref pushed; see manifest). **Not committed**:
  the pre-commit Guardian Angel hook rejects the candidate on two grounds (see
  "Remaining blockers").
- `darkrei08/pi-extension-pack` (fork) carries the verified bash-fixer npm-native
  correction at `59a612bb0340c11ff347114b739c5deb92ac6915`; upstream PR
  `gwelinder/pi-extension-pack#15` is open. This fork is the intended canonical source of
  `bash-fixer`, and it is now pinned in the repository configuration.

## Verification evidence

| Gate | Result |
| --- | --- |
| `bash tests/settings-sync-merge.sh` (pi-dotenv) | PASS, exit 0 |
| `node --test tests/*.test.mjs` (pi-dotenv, 6 suites) | PASS, exit 0 (fast-anything 15, medium-effort 5, setup-env-safety 7, startup-warnings 3, ha-source 1, package-versions 1) |
| `bash check-config.sh` (pi-dotenv) | PASS, exit 0 |
| bash-fixer `bun test extensions/bash-fixer/index.test.ts` | PASS 18 / FAIL 0 |
| bash-fixer full `bun test` | FAIL 39 of 92 : **pre-existing**: the same 39 tests fail on the untouched upstream baseline `66ffb79`; the set difference is empty, so the fork introduces no regression |
| Preservation helper fixture test | PASS: pushes a dirty worktree, excludes a credential-shaped path, skips an unchanged worktree, exits non-zero when a push fails |
| Final preservation pass (16:30-16:55) | 75 worktrees pushed, 7 worktrees had credential-shaped files excluded, 1 worktree local-only (third-party remote) |
| Secret scan before every push | 0 flagged files in preserved content |
| Remote SHA correspondence | 83/83 matched |

## Machine-local dependencies (rebuild, do not copy blindly)

1. `/root/.pi/agent` : the live Pi profile. Rebuild with
   `cd /root/git/personale/pi.dev/pi-dotenv && ./setup_env.sh --setup`.
   Credential files are **not** in Git and must be re-provisioned by the operator:
   `auth.json`, `cliproxyapi.json` (mode 0600), `mcp-auth.json`, `ha.json` (if used).
2. Session history `/root/.pi/agent/sessions` (26 logs) and `/root/.herdr` (worktrees,
   eahg-backup) are machine-local working state; valuable content has been exported to the
   `prestaged/*` refs.
3. Package clones under `/root/.pi/agent/git` are reinstalled by `pi update --extensions`.
4. CLIProxyAPI runs from a separate checkout/config (`/root/git/cliproxyapi/config.yaml`,
   0600) not tracked in any repository here.
5. Herdr Core runs as a user service; worktree layout under `/root/.herdr/worktrees` is
   regenerated by `herdr`, not migrated.
6. OpenCode Go provider authentication is currently unavailable on this host : see below.

## Security finding (operator action)

`cliproxy-store` tracks a provider credential JSON (`auths/codex-23eb989b-...-plus.json`)
in committed history (`cffa73e`), so it is already present on that repository's remote.
**Rotate that credential, then purge it from history.**

The preservation helper excludes any path whose name or blob matches a
credential pattern from the snapshot trees it creates, so no *new* copy of the file enters a
snapshot tree. Exclusion does not remove it from the parent history: a snapshot ref built on
top of `HEAD` still references the same blobs, which is unavoidable while the credential
stays in history. The two snapshot refs created for `cliproxy-store` before this rule existed
therefore contain nothing its remote did not already hold. The helper now reports and skips
any worktree whose history contains a credential blob instead of pushing it; no bundle was
created for `cliproxy-store` in this run, so local modifications to its excluded paths must be
copied off this host by hand.

Other exclusions are false positives in source and test fixtures (`sk-` literals and
JWT-shaped samples); every excluded path is listed in `RECOVERY-MANIFEST.json` under
`excluded_from_snapshots`. An excluded path is removed from the snapshot tree, but not from history: a ref built on
`HEAD` still reaches the blobs that history already contains. Local modifications to an
excluded, untracked path exist only in the working tree on this host: they are deliberately
not published and are not recoverable from any remote ref.

## Third-party repository without push access

`/root/git/personale/docker/managerdocker/dockhand` has local changes but its remote is
`https://github.com/Finsys/dockhand.git`, which this host cannot push to. Its full history
and working tree were exported to `/root/backups/bundles/dockhand-20261216.bundle` (21 MB):
the working tree was snapshotted with a temporary index, the commit was anchored with
`git update-ref refs/heads/prestaged/worktree/dockhand`, and `git bundle create --all` then
included it. That bundle exists **only on this machine**: copy it to another host before
shutdown, then recover the snapshot with

```bash
git clone /root/backups/bundles/dockhand-20261216.bundle dockhand
git -C dockhand branch recovery origin/prestaged/worktree/dockhand
```

The clone restores history only; the snapshot lives in the fetched remote ref, which is why
the command above branches from `origin/`. Paths excluded from the snapshot
(credential-shaped) carry none of their uncommitted modifications into the bundle, and
earlier committed versions may still be reachable in history: check `git log --all -- <path>`
before transferring the bundle off this host, and copy the current file by hand.

## Remaining blockers

- **OpenCode Go routes** (`opencode-go/deepseek-v4.1-flash`, `deepseek-v4-pro`,
  `subq-savant-1.4-free`, `iceman-contributor-free`) warn as unavailable. Cause is
  authentication/entitlement, not configuration drift. Operator decision required: restore
  authentication, or authorize a routing migration. No migration was performed.
- **pi-dotenv staged candidate** is rejected by the Guardian Angel pre-commit review for:
  (a) `sync_pi` lets repository values overwrite live provider/model/compaction settings;
  (b) the regression assertion for the extension-pack supersession was vacuous until the
  seed was changed. Both are real review findings, not CI noise. The candidate is preserved
  remotely and its test suite passes.
- **PEW PR #25** still fails `check`; the SEC-02 lockfile regeneration is blocked because
  the running Pi process still loads the old bash-fixer policy (the corrected package is
  installed and pinned, awaiting a `/reload` or restart).
- **bash-fixer upstream PR #15** is open and unreviewed. Local recovery does not depend on it.

## Re-running preservation

The helper used for this pass lives outside the repository at
`/root/backups/preserve-worktrees.sh`. It is deliberately not committed: it publishes work,
it needs review before use, and its fail-closed behaviour (credential exclusions, history
refusal, push verification) is specific to this host.

It does three things per worktree: assemble a snapshot commit in a temporary index so the
commit pointer, the index and the files stay untouched; exclude any path whose name or blob
matches a credential pattern, reporting it by path; and push the result to
`prestaged/worktree/<worktree>-<timestamp>`, aborting instead of pushing when a git command
fails.

Limits observed in this run, which any re-run inherits: a snapshot built from the working
tree does not capture staged content that exists only in the index; an excluded path is
still present in the parent history, so a repository that already committed a credential
must be rotated and purged rather than re-published; and `git bundle --all` does not include
uncommitted changes, so a bundle is only meaningful after its snapshot commit is anchored to
a ref with `git update-ref`.

## Resume on the new server

```bash
# 1. toolchain
node --version   # v22.23.4 or newer within the repository's supported range
npm --version    # 12.2.3
bun --version    # 1.4.4

# 2. clone the primary repositories
git clone https://github.com/darkrei08/pi-product-engineering.git
git clone https://github.com/darkrei08/pi-dotenv.git
git clone https://github.com/darkrei08/pi-extensible-workflows.git
git clone https://github.com/darkrei08/pi-extension-pack.git
git clone https://github.com/darkrei08/pi-herdr-orchestration.git

# 3. recover any preserved state : repeat the fetch inside EVERY repository you cloned
for repo in pi-product-engineering pi-dotenv pi-extensible-workflows pi-extension-pack pi-herdr-orchestration; do
  git -C "$repo" fetch origin 'refs/heads/prestaged/*:refs/remotes/origin/prestaged/*'
done
# then inspect any preserved state, e.g.
git -C pi-dotenv branch resume/startup-recovery origin/prestaged/worktree/pi-startup-recovery-20261216-160000
# index-only snapshots, one ref per worktree that needed one:
git -C pi-dotenv branch resume/index origin/prestaged/index/root-git-personale-pi.dev-pi-dotenv-worktrees-pi-startup-recovery-20261216-181500

# 4. rebuild the Pi profile
cd pi-dotenv && ./setup_env.sh --setup
# then re-provision credentials: auth, cliproxyapi (0600), mcp-auth, ha

# 5. reinstall extensions
pi update --extensions
```

## Next recommended actions

1. Re-provision the OpenCode Go provider credentials (or record the routing decision).
2. `/reload` Pi once the corrected `bash-fixer` fork is installed, then resume PEW SEC-02
   with `npm install --package-lock-only --ignore-scripts`.
3. Re-assign the pi-dotenv staged candidate to a human reviewer, address the two Guardian
   Angel findings, then commit and open the PR against `dev`.
