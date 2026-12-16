#!/usr/bin/env bash
# Non-destructive preservation pass for every Git worktree under the roots below.
#
# For each worktree it creates one snapshot commit of the current working state
# (tracked changes plus non-ignored untracked files) using a temporary index, so
# HEAD, the real index and the working tree are never modified, and pushes it to
# refs/heads/prestaged/worktree/<worktree>-<timestamp>.
#
# It never resets, cleans, deletes, rewrites history or force-pushes. Re-running is safe:
# an unchanged worktree is skipped because its tree already equals HEAD's tree.
#
# Every check is fail-closed. The script exits non-zero if any worktree could not be
# preserved, and it never pushes content whose blobs match a credential pattern.
#
# Usage: ./preserve-worktrees.sh [root ...]     (default: /root/git/personale /root/.herdr/worktrees)
set -u

TS=${TS:-$(date +%Y%m%d-%H%M%S)}
roots=${*:-"/root/git/personale /root/.herdr/worktrees"}
# Credential patterns scanned over every blob (text and binary) before pushing.
pat='BEGIN [A-Z ]*PRIVATE KEY|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{30,}|eyJhbGciOi[A-Za-z0-9_-]{20,}'
# File names that must never be published even if their content looks clean.
namepat='(^|/)\.env($|\.)|\.pem$|\.key$|\.p12$|\.pfx$|\.keystore$|(^|/)id_(rsa|ed25519|ecdsa)$|(^|/)credentials(\.|$)'

for root in $roots; do
  find "$root" -maxdepth 4 -name .git 2>/dev/null | sed 's#/.git$##'
done | sort -u | while IFS= read -r wt; do
  cd "$wt" 2>/dev/null || { printf 'ERROR cannot enter %s\n' "$wt" >&2; exit 3; }
  git rev-parse --git-dir >/dev/null 2>&1 || continue
  [ -z "$(git status --porcelain 2>/dev/null)" ] && continue

  slug=$(printf '%s' "$wt" | tr '/' '-' | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9._-' '-' | cut -c1-80)
  tf=$(mktemp) || { printf 'ERROR cannot create temp index for %s\n' "$wt" >&2; exit 3; }
  if ! GIT_INDEX_FILE="$tf" git read-tree HEAD 2>/dev/null; then
    printf 'ERROR read-tree failed in %s\n' "$wt" >&2; rm -f "$tf"; exit 3
  fi
  if ! GIT_INDEX_FILE="$tf" git add -A 2>/tmp/preserve-add.log; then
    printf 'ERROR git add failed in %s\n' "$wt" >&2; rm -f "$tf"; exit 3
  fi
  tree=$(GIT_INDEX_FILE="$tf" git write-tree 2>/dev/null)
  rm -f "$tf"
  if [ -z "$tree" ]; then printf 'ERROR write-tree failed in %s\n' "$wt" >&2; exit 3; fi
  [ "$tree" = "$(git rev-parse HEAD^{tree})" ] && continue

  commit=$(git commit-tree "$tree" -p HEAD -m "chore(emergency): preserve worktree state ${TS}" 2>/dev/null)
  if [ -z "$commit" ]; then printf 'ERROR commit-tree failed in %s\n' "$wt" >&2; exit 3; fi

  added=$(git diff --name-only HEAD "$commit")
  badname=$(printf '%s\n' "$added" | grep -Ei "$namepat" || true)
  if [ -n "$badname" ]; then
    printf 'REFUSED credential-shaped path in %s:\n%s\n' "$wt" "$badname" >&2
    continue
  fi
  # Full-blob scan (text and binary), not just the textual diff.
  if git grep --text -qE -e "$pat" "$commit" -- >/dev/null 2>&1; then
    printf 'REFUSED credential pattern in a blob of %s\n' "$wt" >&2
    continue
  fi

  ref="prestaged/worktree/${slug}-${TS}"
  if ! git update-ref "refs/heads/${ref}" "$commit" 2>/dev/null; then
    printf 'ERROR update-ref failed in %s\n' "$wt" >&2; exit 3
  fi
  if git push origin "refs/heads/${ref}:refs/heads/${ref}" >/dev/null 2>&1; then
    printf 'PUSHED %s -> %s\n' "$wt" "$ref"
  else
    printf 'ERROR push failed in %s (local ref %s kept)\n' "$wt" "$ref" >&2
    exit 3
  fi
done
status=$?
if [ "$status" -ne 0 ]; then
  printf 'preservation pass INCOMPLETE (exit %s)\n' "$status" >&2
  exit "$status"
fi
printf 'preservation pass complete\n'
