# Conventions

## Code style

Not yet defined (no code in repo).

## Architecture patterns

Not yet defined. Record patterns here (with reasons) as code lands.

## Testing

Not yet defined. Record test commands here once a stack exists; agents must be able to run them non-interactively.

## Git & delivery

- Branch model: `dev` is the integration branch; feature branches from `dev`, never into `main` directly.
- Remote: `darkrei08/pi-product-engineering` (GitHub, public).
- Review gate: GGA pre-commit hook (`.git/hooks/pre-commit` -> `agents/gga-pi/run-gga.sh`, shared profile via `.gga` symlink). Never `--no-verify`.
- Contribution policy: `CONTRIBUTING.md` (branch from `dev`, `type/short-description`); review rules in `REVIEW_RULES.md`; PR template in `.github/pull_request_template.md`.
- Graphify: git hooks installed (`post-commit`/`post-checkout`/`post-merge`/`post-rewrite`, merge driver registered); `graphify-out/` is git-ignored and regenerable. Hooks coexist with the ai-memory-kit hooks (marked blocks).
- Commit `.ai/` + `.engram/` together with the change they describe (`aimem sync` first).

## Documentation

- Agent-facing config: `docs/agents/*.md` (issue tracker, triage labels, domain docs).
- Persistent memory: this `.ai/` tree; ADRs are immutable once Accepted except the Status/Superseded-by metadata flip when a new ADR supersedes them (body never edited).
