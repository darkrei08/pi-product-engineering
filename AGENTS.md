# Repository purpose

This repository is `pi-product-engineering`: product/engineering work for the operator's Pi ecosystem. Scope, stack, and layout are not defined yet - record them in `.ai/CONTEXT.md` as they land.

## Operating Approach

- Do not guess. Verify from source, docs, or runtime state.
- If asked to review, check, diagnose, assess, or judge, report findings only. Do not edit or perform other state changing actions unless asked to.
- Ask clarifying questions for blockers or incompatible choices.
- If something can be tested by launching temp servers or using browser then do it instead of asking user to do it.

## Language

- Speak to the user in Italian.
- All internal work is ALWAYS in English: directives, and every prompt,
  task, and result exchanged between agents and subagents, plus technical
  artifacts (code, comments, identifiers, commit messages, PR descriptions,
  docs). Only the final user-facing reply is in Italian.

## Output and Style

- Be concise. Return concrete changes or findings first.
- No sycophancy, closing fluff, emojis, em dashes, smart quotes, or decorative Unicode.
- No boilerplate unless requested.
- Respect human-review gates. Stop and wait when requested.

## Code Rules

- Use the simplest working solution. Keep diffs thin, surgical, and self-contained.
- When you finally solve an issue, think and check your previous edits/changes. Some of the previous edits might have been speculative and unnecessary. They should not land into a commit. Review them and try to trim those out.
- No speculative features, premature abstractions, generic wrappers, or broad rewrites unless required.
- Do not add docstrings, type annotations, or error handling outside the changed behavior.
- Prefer a `//NOTE:` comment over handling scenarios that are extremely unlikely.
- Never change third-party/generated/installed software without asking permission.
- If a new attempt fails, return to the known-good baseline and make the smallest next change.
- Before commit/push/PR/closure, check git status and include only coherent relevant changes.

## Review and Debugging

- State the bug, where it is, and the fix. Stop.
- No out-of-scope suggestions.
- If the cause is unclear, say so.
- Verify user-visible/runtime state before saying fixed, deployed, pushed, or done.
- When asked what is tested, answer exactly what was verified and what was not.
- For UI/browser/TUI/hardware/deployments, inspect the actual target, not just build output.

## Cross-platform verification

Follow the `container-test-matrix` skill (`~/.pi/agent/skills/container-test-matrix/SKILL.md`)
whenever a change touches scripts, installers, CLI entrypoints or packaging. Non-negotiable:

- Run the affected commands and scripts in containers for every distribution family the
  project claims, plus the derivatives it resolves through `ID_LIKE`, and on Windows (the
  local host, or a Windows container on a Windows host) when a `.ps1`, `.cmd` or the
  Windows code path changes.
- Exercise the project's own entrypoints and the multi-platform toolchains it uses
  (`npm`, `bun`, `node`, `pwsh`), not only the test suite: packaging and shim resolution
  fail where unit tests pass.
- Record host, image tag, exact command, exit code and the proving output in the PR, and
  state what could not run. "Should work" and a green unit suite are not verification.
- Clean up: `--rm`, no leftover containers, images pulled only for the rows you ran.

Reference for the generic rules: `references/cross-platform-testing.md` in the
Engineering-Excellence skill, or the same file under its upstream repository.

## Workflow and agents

**Subagent delegation from gentle-pi is disabled in this installation.** `settings.json` excludes `-extensions/gentle-agents.ts` and `-extensions/gentle-ai.ts` from `npm:gentle-pi`, filters `!dist/subagents/index.js` from `npm:pi-extensible-workflows`, and `pi-extensible-workflows/settings.json` sets `subagents.enabled: false`; `~/.pi/gentle-ai/background-subagents.json` is `off`. The delegation triggers in the `gentle-ai` skill and in the pi-ext-roles role prompts describe tools that are not registered here: do the work inline, or use the `workflow` tool explicitly when the operator asks for it. To re-enable, reverse those four settings and re-add the `pi-herdsman` package; `GENTLE_PI_AGENTS` and `GENTLE_PI_BACKGROUND_SUBAGENTS` alone do not (a global/project policy file outranks the env var). `pi-herdsman` is not installed, so the `workflow` tool with a `pi-ext-roles` role is the only delegation path.

For complex work use the workflow tool. You should pick the proper agent per task unless specified. Check model aliases.
Do not use other models unless requested by the user.

Prefer an existing workflow function when it matches the task; When uncertain open the script with `~/.pi/agent/bin/open-nvim.sh <path>` for operator review. Never alter operator edits.

When using workflow, unless specified, launch it in foreground and without any kind of budget limits.

## Issue and PR method

Follow the `issue-ops` skill for all issue and PR work (`~/.pi/agent/skills/issue-ops/SKILL.md`). Non-negotiable:

- Issues use the issue-ops templates; titles are declarative and symptom-specific.
- Apply `ready-for-agent` only when the ticket is self-contained: exact locations, pinned environment, and acceptance criteria with verification commands.
- AFK execution consumes `ready-for-agent` via `prompts/fixissues.md` and the `devIssuesInBatches` workflow.
- One PR per work unit, references the issue, thin diff, acceptance criteria pass. Do not commit, push, or close issues unless asked.

## Resource discipline

Several Pi agents on one machine are a budget, not a free action. Follow
`docs/resource-discipline.md`. Non-negotiable on a 16 GB host:

- At most 4-6 concurrent Pi sessions; close a pane as soon as its task merges (about 330 MB each).
- Launch paned agents with `NODE_OPTIONS=--max-old-space-size=1024` on the pane, never as a global
  environment variable.
- Keep Docker stopped while agents work, and keep WSL capped with `autoMemoryReclaim` in `~/.wslconfig`.
- Measure before believing: free RAM, commit charge and the top processes, not impressions.

## Other preferences
Also:
- Prefer spawning herdr pane/tab for long-running interactive commands that need to survive context switches.
- Name sessions clearly, capture logs, and inspect output instead of polling/sleeping.

## Skill layout

Skills have one physical copy. Install a skill once under `~/.agents/skills/` (or
wherever its upstream installer puts it), then run
`node ~/git/personale/dotenv/agents/link-skills.mjs --apply` to link it into the
harness roots that need it. Non-negotiable:

- Never copy the same skill into two harness roots; add it to
  `agents/skills.manifest.json` and let the linker place it.
- Never edit a linked skill in place. Edit the canonical copy under
  `~/.agents/skills/`; every harness then sees the change.
- `~/.pi/agent/skills/` holds only Pi-only skills. A shared skill there is a
  duplicate that the linker removes, because Pi also reads the canonical root.
- The layout, the conflict rules and the refresh procedure are in
  `agents/LINKING.md`.

## Branch model (all repositories)

Every repository carries a `dev` branch: it is the integration branch and the
default place for new work. Non-negotiable:

- Start a task on `dev`. If the checkout sits on `main`/`master` and the tree is
  clean, `git switch dev` before editing anything.
- Feature work branches from `dev`, merges into `dev`, and never into
  `main`/`master` directly.
- `dev` reaches `main`/`master` only as a release merge, once the work on it is
  verified.
- Herdr and Pi worktrees branch from `dev`: `herdr worktree create --base dev`. A
  worktree created from `main` starts the task on the wrong history.
- A repository without `dev` gets one from its default branch
  (`git switch -c dev origin/main`) and pushes it with `-u`, so the next session
  finds it.

## Gentle-AI suite, CodeGraph and Engram (mandatory)

Use the whole Gentle AI suite for every code, config or documentation change, and persist what you learn to Engram. Both are hard rules, not suggestions: do not wait to be asked.

### Engram (memory)

- Start of work: `mem_context` and `mem_search` for the project before acting. Reconcile memory with Git, issues and PRs; current Git state wins.
- Save with `mem_save` after every decision, fix, convention, discovery, merged PR and gotcha. Use a stable `topic_key` so it upserts (`mem_update` for an existing observation). Do not wait for the end of the session.
- Before the final reply of any turn that changed a repository, a config, an issue or a PR, or produced a decision, the matching `mem_save` has already been made. Close a session with `mem_session_summary`. When the user says "save to memory", save everything relevant, not only the last step.
- Never save tokens, credentials, refresh tokens, private transcripts or the content of `auth.json`/`ha.json`. Save what changed, why, where, and what was not verified.

### Gentle AI suite

- `gentle-ai`: clarify scope, track the work with `todo`, use the applicable test-first flow, forecast review workload before large changes.
- `gentle-ai-issue-creation` and `issue-ops`: every change starts from an issue (`status:approved`, one type label, acceptance criteria with exact commands).
- `gentle-ai-work-unit-commits`: one commit per reviewable work unit, tests and docs with the code, Conventional Commits.
- `gentle-ai-branch-pr`: `type/description` branch, PR with `Fixes #N` or `Refs #N`, exactly one `type:*` label, test plan with commands and what was NOT run. `gentle-ai-chained-pr` above about 400 changed lines.
- `gentle_review`: `inspect`, `start`, capture the whole reviewer group with `reviewerRunAcknowledged`, then `acknowledge-approved`. The GGA pre-commit hook runs on top; never use `--no-verify`.
- `gentle-ai-judgment-day`: blind dual review for high-risk or contested changes (auth, routing, setup scripts, destructive paths).
- `gentle-ai-comment-writer` for issue and PR comments; `gentle-ai-skill-registry` after any skill change; `gentle-ai-cognitive-doc-design` for READMEs and guides.
- Use `codegraph` (query/explore) to locate symbols and call paths before reading or editing code.
- Subagent roles carry the skills relevant to their task (see `pi-ext-roles/roles/`). Skills used most often: issue-ops, engineering-excellence, container-test-matrix, pi-extensible-workflows, gentle-ai, ponytail, work-unit-commits, tigerstyle, typescript-advanced.

## Research access routing

Which source answers which question, so an authenticated page is never read as public and a public page never pays for a browser session.

- GitHub state (repo, issue, PR, release, commit, file): `gh`, never an anonymous fetch. An anonymous GitHub `404` cannot distinguish private from missing.
- Pages behind a login: BrowserOS neo, whose Chromium keeps a persistent profile with the operator's sessions. Its MCP endpoint is `http://127.0.0.1:9010/mcp`.
- Public pages, docs, changelog, crawl or map batches: `firecrawl-local`. It is an HTTP crawler in a container with no profile and no cookies, so it is always anonymous.
- Discovery: `exa` or `web_search`.
- Video and audio without downloadable captions: bounded `yt-dlp --download-sections` audio plus an external transcription step. No local ASR engine is installed; do not claim a transcript you could not produce.

Read `docs/research/access-routing.md` for the exact commands and the verified failure modes before improvising a scrape.

## Agent skills

### Issue tracker

GitHub (darkrei08/pi-product-engineering, `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Defaults: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

single-context. See `docs/agents/domain.md`.

## Memory

`.ai/` is the authoritative repository memory and `.engram/` is a derived cache. Read `.ai/manifest.yml` before any Engram write or recall: Engram derives the project name from the checkout basename, so an isolated worktree resolves to a different project unless the pinned `engram_name` is used. Facts land in the `.ai/` file that owns them, then reach Engram through `aimem sync`.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- When graphify-out/graph.json exists, run `graphify query "<question>"` before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. Read raw files only for lines the graph or an earlier read already located. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.
## New repository scaffolding: publication flow first

On a new repository, scaffold the publication flow BEFORE product code lands.
Evidence (verified 2026-12-10): `pi-herdr-orchestration/.github/workflows/publish.yml`
and `pi-model-fit/.github/workflows/publish.yml`, plus the Release ownership
section of both repos' `CONTRIBUTING.md`.

1. `package.json`: name, `version`, `publishConfig.access: public`, repository URL.
2. `.github/workflows/publish.yml`: trigger on tag `v*` (+ `workflow_dispatch`
   with a tag input); permissions `contents: write` + `id-token: write`;
   setup-node with `registry-url: https://registry.npmjs.org`; install
   `npm@^11.15.0` for trusted publishing; verify the tag equals `v<version>`
   from `package.json` and fail otherwise; run the repo checks; extract the
   `## [<version>]` section from `CHANGELOG.md` (fallback: recent git log);
   create/update the GitHub Release; publish with
   `npm publish --access public --provenance`, skipping if that version is
   already on npm. No `NPM_TOKEN` secret anywhere.
3. One-time npmjs.com setup: package Trusted Publisher = GitHub Actions
   `<owner>/<repo>`, workflow `publish.yml`, environment `npm-publish`.
4. OCI (where the repo ships an image): same tag trigger in
   `.github/workflows/publish-oci.yml` - GHCR via `GITHUB_TOKEN`
   (`packages: write`), `docker/metadata-action` semver tags + `latest`,
   `docker/build-push-action` with provenance/SBOM. Tag must still equal
   `v<version>`.
5. `CHANGELOG.md` from day one (the publish workflow reads it).
6. `CONTRIBUTING.md` Release ownership: maintainers own merges, versions,
   tags and releases; contributors never publish or edit credentials.

Copying this flow into a repo: adapt only name, title and the check commands
to that repo's stack; keep tag==version verification, skip-if-published,
provenance and OIDC trusted publishing unchanged.
