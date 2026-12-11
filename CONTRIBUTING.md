# Contributing to pi-product-engineering

Same policy across every repository of mine, so a contributor learns it once. `README.md` says what this repository is; this file says how a change gets accepted.

## Before you start

- Open an issue before any work, per the issue/PR method in `AGENTS.md` (new behaviour, configuration, install step, public or runtime integration, architecture, bug fix, docs). No change is exempt; when scope is unclear, ask in the issue.
- One pull request carries one coherent change. Rebase on current `dev` before review.
- Branch from `dev` and name the branch `type/short-description` (`feat/`, `fix/`, `docs/`, `chore/`, `refactor/`). `dev` is the integration branch; it reaches `main` only as a verified release merge.

```bash
git switch -c <type>/<short-description> origin/dev
```

## Validation gate

Run the whole gate before opening or updating a pull request, including docs-only changes:

```bash
git fetch origin dev
git diff --check origin/dev...HEAD
npm test
```

`npm test` runs the Node test suite (`node --test` over `test/` and the extension tests). Keep its command in `.github/pull_request_template.md` in sync with this gate. Changes to scripts, CLI entrypoints or packaging (for example `scripts/apel/sample.mjs` or `scripts/apel/grade.mjs`) also follow the container test matrix: run the affected commands in containers for every claimed distribution family (plus derivatives resolved through `ID_LIKE`, and Windows where the Windows path changes), exercise the project entrypoints and toolchains, and record host, image tag, exact command, exit code and proving output in the PR, stating what could not run.

Rules that keep the result honest:

- A check that fails for a reason your change did not cause is named in the pull request with its evidence, never reported as passing and never dropped from the command.
- `.gitattributes` stores every text file as LF and keeps `*.ps1`, `*.cmd` and `*.bat` at CRLF, so a Linux, macOS or Windows checkout sees the same bytes. Do not bypass it, and do not commit a file whose line endings your editor changed.

## Pull requests

Use `.github/pull_request_template.md`: it asks for the problem, the solution, the linked issue, the commands you ran with their results, and any configuration or compatibility impact.

- State pending validation explicitly. Do not describe unchecked work as verified.
- Update the documentation the change makes stale in the same pull request.
- Commit messages use Conventional Commits (`type: description`) and state what changed and why.

## What a good change looks like

- The smallest diff that fully solves the problem. No speculative options, wrappers or "for later" code.
- Existing behaviour is preserved unless the issue says otherwise.
- New non-trivial logic (a branch, a loop, a parser, a path resolver) leaves at least one small test or an assert-based self-check. A shortcut with a known limit gets a `shortcut:` comment naming the limit and when to upgrade.
- Behaviour claims come with the command that proves them.

## Release ownership

Maintainers own merging and releases. Contributors must not publish packages, bump versions, create tags or releases, or edit publishing credentials.

Publication flow (copied from `pi-herdr-orchestration` and `pi-model-fit`): merging to `dev` does not publish. A maintainer bumps `package.json`, then pushes a tag matching it exactly (`v<version>`); `.github/workflows/publish.yml` verifies tag == version, creates/updates the GitHub Release from `CHANGELOG.md`, and publishes to npm via trusted publishing (OIDC, `--provenance`, skipped if that version already exists). One-time setup on npmjs.com: configure the package's Trusted Publisher as GitHub Actions `darkrei08/pi-product-engineering`, workflow `publish.yml`, environment `npm-publish` (no `NPM_TOKEN` secret).
