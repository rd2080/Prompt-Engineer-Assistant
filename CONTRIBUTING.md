# Contributing

## Reporting a problem

Open an issue with your rough prompt, the output `/reprompt` produced and what you expected. Remove any secrets from the prompt first.

## Making a change

1. Make the change in `scripts/`, `SKILL.md`, `references/` or `dashboard/`. Never edit `plugin/` by hand: it is generated.
2. Regenerate the plugin: `npm run package:plugin`.
3. Run the checks: `npm run check`. It must pass before you open a pull request.

## Where things live

| Path | What it owns |
|---|---|
| `SKILL.md` | The `/reprompt` protocol the model follows. |
| `scripts/reprompt-hook.js` | The hook that scores a prompt and builds the context for the model. |
| `scripts/reprompt-score.js`, `scripts/scorer.js` | The six-dimension score and the gate. |
| `scripts/reprompt-log.js` | The run log: writing, reading, `--show`, `--purge`. |
| `scripts/reprompt-capture.js` | Copies each run's conversation into the log, with masking. |
| `scripts/redact.js` | The one set of secret patterns, used by the log and project memory. |
| `scripts/project-memory.js` | Stable project facts that later runs reuse. |
| `scripts/run-mode.js`, `scripts/run-loop.js` | Run modes, the gated-action list, and the per-action check the model calls. |
| `scripts/example-search.js` | Validates the few-shot example search results. |
| `scripts/team-mode.js`, `scripts/workflow-mode.js`, `scripts/goal-mode.js` | The `--team`, `--build`, `--workflow` and `--goal` modes. |
| `references/` | Templates the model reads once as checklists. |
| `dashboard/` | The local dashboard that reads the run log. |
| `docs/audit/` | The improvement catalogue and the findings behind it. |

## Adding a script

1. Put it in `scripts/`. A `*.test.js` file next to it is run by `npm run test:reprompt` or `npm run test:dashboard-server`.
2. Add the test file to the matching `test:*` script in `package.json`. The `test-wiring` test fails if you forget.
3. Names starting with `package-`, `check-`, `validate-` or `run-*-benchmark` are developer tools and are not shipped in the plugin.

## Adding a run mode

Add it to `RUN_MODES` in `scripts/run-mode.js`, then update the run-mode section of `SKILL.md`. The run-mode tests check that the skill and the code agree on the gated actions.

## Measuring quality

- `npm run measure:scorer` prints how well the scorer separates labelled good prompts from weak ones. It is free and runs offline.
- `npm run live:check -- <model-id>` runs two scripted conversations through a real model with the plugin loaded. It costs model tokens, so it is not part of `npm run check`.
- `npm run live:summarize -- <results-root>` combines the summaries from live shards.

## Pre-commit hook

The plugin folder is generated. To keep it in step automatically, turn on the hook once per clone:

```bash
git config core.hooksPath .githooks
```

On each commit it regenerates `plugin/` and stages it, so a stale copy cannot be committed.
