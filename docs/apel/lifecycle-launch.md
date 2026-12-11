# APEL lifecycle: launch

The lifecycle router is registered as the workflow function `apelLifecycle`
by the Pi extension in `extensions/apel-lifecycle/index.js` (declared in
`package.json` under `pi.extensions`; `pi-extensible-workflows` is a peer
dependency provided by the host). Install or link this package in Pi, then
reload/restart Pi so the extension registers before the workflow registry
freezes; the function then appears in `workflow_catalog()`.

Routing contract: Section 1 of `lifecycle-contracts.md`. The router is pure:
given the input kind it selects exactly one next step and its artifact,
then runs exactly one agent call to produce that artifact. Unknown or
missing input kinds resolve to the earliest step, Discover. A change
verifiable in one minute sets `oneMinuteCheck: true` and enters at Verify,
with the skipped steps recorded in the result (`skipped`) rather than
silently skipped.

## Invoke

Launch a workflow whose script calls the registered function:

```json
{
  "name": "apel-lifecycle",
  "script": "return await apelLifecycle(args);",
  "args": {
    "inputKind": "idea_no_evidence",
    "task": "Decide whether to build a small invoicing tool",
    "priorArtifact": "none",
    "oneMinuteCheck": false
  },
  "foreground": true
}
```

Fields:

| Field | Required | Meaning |
|---|---|---|
| `inputKind` | no | One of `idea_no_evidence`, `evidence_no_commit`, `proposal_accepted`, `design_accepted`, `build_candidate`, `review_passed`, `released_with_data`. Any other or missing value routes to Discover. |
| `task` | no | Task text handed to the routed step's agent. |
| `priorArtifact` | no | Previous step's artifact (the next step's only required input). Defaults to `none`. |
| `oneMinuteCheck` | no | `true` routes to Verify and records Discover/Define/Design/Build as skipped. |

Result: `{ step, artifact, skipped, result }`: the routed step, the
artifact it was asked to produce, any recorded skips, and the agent's
output for the artifact.
