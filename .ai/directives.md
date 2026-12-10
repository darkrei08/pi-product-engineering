# Repo-specific directives

## Always

- Read `.ai/CONTEXT.md`, `.ai/conventions.md`, `.ai/directives.md`, `.ai/todo.md` before planning or editing.
- Persist decisions/fixes/conventions to `.ai/` (Markdown first) and Engram, then run `aimem sync`.
- On a fresh clone/machine run `aimem bootstrap` to rehydrate Engram from `.engram/chunks/`.

## Never

- Never commit secrets, tokens, or credentials to `.ai/` or Engram.
- Never edit the shared GGA profile through this repo's `.gga` symlink target in place for repo-local changes; use a local `.gga.local` override (git-ignored) if needed.

## Preferences

- Keep memory entries concrete: verified facts, exact commands, file paths.

## Language

Operator replies in Italian; technical artifacts (code, comments, commits, docs) in English.
