# Legacy (parked upstream) code

This repo started as a fork of RePrompter. `/reprompt` is the only live feature. The code below is still here, still tested, but the live feature does not use it. Nothing has been deleted.

## What /reprompt actually uses

`reprompt-hook.js`, `reprompt-score.js`, `reprompt-log.js`, `reprompt-capture.js`, `reprompt-export.js`, `scorer.js`, `template-match.js`, `reverse-draft.js`, `reverse-engineer.js` (needed by reverse-draft), `recipe-fingerprint.js` (needed by reverse-engineer), `project-memory.js`, `reprompt-copy.js`, plus the `dashboard/` server. Their tests run in `npm run check`.

## Parked modes

| File or group | What it was for | Status |
|---|---|---|
| `goal-command.js` | The upstream goal command | Parked, unused |
| `workflow-command.js`, `references/workflow-template.md` | The upstream workflow command | Parked, unused |
| `repromptverse-runtime.js`, `run-supervisor.js`, `runtime-adapter.js`, `runtime-adapter-openclaw.js`, `references/runtime/` | Repromptverse: multi-agent team runs and their runtime | Parked, unused |
| `intent-router.js`, `capability-policy.js`, `context-builder.js`, `pattern-selector.js`, `artifact-evaluator.js`, `references/patterns/` | Routing and evaluation helpers for the parked modes | Parked, unused |
| `version-check.js` | Upstream update check | Parked, unused |
| `reverse-engineer.js` (+ `recipe-fingerprint.js`) | Works backwards from an output to a prompt | In use: required by `reverse-draft.js` (reverse mode) |

## Flywheel, telemetry, benchmarks

| File or group | What it was for | Status |
|---|---|---|
| `outcome-collector.js`, `outcome-record.js`, `evaluate-outcome.js`, `strategy-learner.js`, `flywheel-sync.js`, `references/outcome-schema.md` | Flywheel: collect outcomes and learn which strategies work | Parked, unused |
| `telemetry-schema.js`, `telemetry-store.js`, `observability-contract.js`, `run-observability-report.js` | Run telemetry and reports | Parked, unused |
| `run-swarm-benchmark.js`, `run-provider-benchmark.js`, `run-realworld-benchmark.js`, `run-flywheel-benchmark.js`, `benchmarks/` | Upstream benchmarks (they rewrite files under `benchmarks/`) | Parked, unused |

## Templates (`references/*-template.md`)

| File or group | What it was for | Status |
|---|---|---|
| `bugfix`, `security`, `testing`, `api`, `ui`, `refactor`, `docs`, `research`, `content`, `feature` templates | Task-type prompt skeletons picked by `template-match.js` | In use (check `TYPES` in `template-match.js` for the exact list) |
| `reverse-template.md`, `oneshot-template.md` | Reverse mode and one-shot prompts | Not used by `/reprompt` today. Reverse mode uses `reverse-engineer.js`, not this template. |
| `repromptverse-template.md`, `swarm-template.md`, `team-brief-template.md`, `*-swarm-template.md`, `design-loop-template.md` | Multi-agent and team prompts | Parked, unused |
| `legacy-modes.md` | Notes on the old modes | Parked reference |

## Running the legacy checks

- `npm run check` runs the core: template and tool validation, `test:reprompt`, dashboard, plugin package.
- `npm run check:legacy` runs every parked test and benchmark. Benchmarks rewrite files under `benchmarks/`; run `git checkout -- benchmarks` afterwards.
- `npm run check:all` runs both.
