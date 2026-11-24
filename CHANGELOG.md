# Changelog

All notable changes to the /reprompt plugin are listed here, newest first.

## Unreleased

### Fixed
- Remembered project facts are no longer lost when two runs save at the same time. Saves and forgets take a lock, and the memory file is written through a temp file and renamed, so it is never half-written. A stale lock (older than 2 seconds) is removed. In a test of 5 rounds of 12 parallel saves, the unlocked version lost 24 facts and the locked version lost none.

## 14.5.0 - 2026-11-24

### Added
- Run modes are enforced in code, through plugin hooks (`scripts/run-guard.js`). After "Run it now", build tools are blocked until a mode is chosen.
- Ask before critical actions: a gated action (push to main, delete, prod, paid install) is denied, and a finished run waits for the user's "Is this finished?" yes.
- Autonomous loop: an unfinished run cannot stop; it is sent back to work with the last check's reason. A safety cap of 100 forced continues.
- Done-list items are decided by evidence and by check commands: an item with a check command passes only when the command exits 0, and a bare "true" with no evidence stays pending.
- The run record in `.reprompt/` is locked against writes during a run.

## 14.4.1 - 2026-11-17

### Changed
- The gate floor for a single dimension is now 3 (was 4); specificity stays at 5. On 125 prompts delivered in the first live sample, floor 4 would have blocked 63 of 112 prompts that reached 7 (mostly verifiability and decomposition, which a keyword count can only raise by repeating words). Floor 3 blocks 10 and still blocks the generic template (specificity 1).

## 14.4.0 - 2026-11-17

### Added
- Dashboard shows the gate result, checklist coverage and verdicts.
- Live test cases for `--team`, `--build` and one more reference-material case (`tests/fixtures/mode-cases.json`), with checks for the agent table and the done-list.
- README modes table and `docs/live-test-checklist.md`.

## 14.3.0 - 2026-11-17

### Added
- `/reprompt --team <text>`: the finished prompt is a brief for a small team of agents (table of agent, owns, output, check; stop rule; max 2 retries), using the matching swarm template as a checklist.
- `/reprompt --build <text>`: the finished prompt builds a whole app, game, site or document in one run, with a done-list and the user's hard negatives word for word.
- Reference-material flag in the hook: a request that points at existing solutions, samples or templates tells the model to ask what to follow and never choose zero-shot.
- `## Role` must name the domain and situation, and `## Why this matters` may not be invented.

## 14.2.0 - 2026-11-17

### Added
- The gate result (good, blocking dimensions) is logged at start, per round and at the end, and exported.
- `--check` and `reprompt-insights.js` report the coverage checklist (covered vs assumed).
- The handoff asks "How was this prompt?" and logs the verdict as feedback.

## 14.1.0 - 2026-11-17

### Changed
- Stricter gate: overall 7, no dimension under 4, specificity at least 5. A coverage checklist (goal, audience, constraints, output format, success check, examples) must be complete before the questions stop.

## 14.0.0 - 2026-11-16

### Added
- `/reprompt --goal <text>`: the final reply also includes a `/goal` command block built by script from `goal-command.js`.
- `/reprompt --workflow <text>`: runs the normal protocol, names the parallel steps and their checks, and ends with a Workflow command block built by script from `workflow-command.js`.

### Changed
- The plugin is renamed to `prompt-engineer-assistant`. The `/reprompt` command, the skill folder and the `~/.reprompter` log folder are unchanged, and the hook accepts both plugin-qualified command names.

## 13.9.0 - 2026-11-16

### Added
- Feedback report: `scripts/reprompt-insights.js` compares your good/ok/bad verdicts with the script's final scores, lists disagreements and suggests scorer or question-loop changes (`--json` supported).

### Changed
- `npm run check` is now the fast core check. The parked upstream tests and benchmarks moved to `npm run check:legacy`, and `npm run check:all` runs both. `LEGACY.md` lists the parked upstream code.

## 13.8.0 - 2026-11-16

### Added
- Project context memory: /reprompt remembers stable project facts (stack, conventions, test command, audience) in `.reprompt/project-memory.json` and no longer re-asks them. Manage with `scripts/project-memory.js --list/--set/--forget/--clear`; disable with `REPROMPT_MEMORY=0`.
- Run-it handoff: after the reply, /reprompt asks "What next?" (Run it now, Copy to clipboard, Adjust it, Done). Copying uses the new `scripts/reprompt-copy.js` (pbcopy, clip, wl-copy, xclip or xsel).

## 13.7.0 - 2026-11-16

### Added
- Reverse mode: `/reprompt --from <file or pasted text>` builds a starting prompt from an existing output (task type, structure, tone) using `scripts/reverse-draft.js`, scores it, and then asks about the new subject.

## 13.6.0 - 2026-11-16

### Added
- Dashboard insights: weakest dimensions (average starting score, how often weakest, change between older and newer runs), technique mix with average gain, skip rate, and score gain per run, plus an average-gain tile. The sample data now carries real dimension scores.

## 13.5.0 - 2026-11-16

### Added
- Task-type templates: a script (`scripts/template-match.js`) decides whether a /reprompt request is a bugfix, API, UI, security, refactor, testing, docs, research, content or feature task, and the hook points Claude to the matching file in `references/` as a checklist for its questions. The final prompt stays in plain sections. Turn off with `REPROMPT_TEMPLATES=0`. The task type is also saved in the run log.

## 13.4.0 - 2026-11-16

### Added
- Every /reprompt conversation is captured live into the run log: follow-up questions, answers, choices, drafts and session metadata, through the Stop and SessionEnd hooks.
- A live dashboard (`npm run dashboard`) that reads the run log on 127.0.0.1 and refreshes every few seconds, so runs from any project appear without a reload.
- Sample runner options: `CASES` to run a subset of cases and `FIXTURE` to use another case file.
- Reference-material cases for checking the reference technique trigger.

### Changed
- A run whose follow-up changed the prompt is shown as "finished, changed in follow-up", and a run finished after a follow-up counts as finished.
- The reference-material trigger is a fourth reason to pick one-shot or few-shot, not zero-shot.

## 13.3.4 - 2026-11-16

### Added
- A schema version in every log line.
- A `--check` command that reports the health of the run log.
- A meta table in the SQLite export.

## 13.3.3 - 2026-11-16

### Added
- A fuller run log with the score, rounds, answers and final prompt for each run.
- A full view of a run and a feedback command (`--feedback`) for a verdict and a note.
- SQLite and CSV export of the run log.
- The reference-material technique trigger.

## 13.3.2 - 2026-11-16

### Changed
- Version bump so installed plugins pick up the fuller run log.

## 13.3.1 - 2026-11-16

### Added
- Full logging of /reprompt runs: rounds, answers, drafts, before-use notes, session and transcript path.
- A sample summarizer and a live sample run of 57 scripted cases with sharding.
