# Improvement catalogue (audit round 1)

Branch: `improvements/audit-round-1`. Each item has a persona, the evidence, the fix, and a status:

- **fixed**: the change is on this branch, with a test.
- **designed**: the fix is specified here but not built in this round.

## Verified by me (code read and run)

1. **Run-mode checks were dead code.** `gatedHits`, `decideAction` and `loopStep` were called only from tests, so the gate and the loop ran only as prose. Fix: `scripts/run-loop.js` is a command the model calls before each action. *Status: fixed.*
2. **Run-mode question skipped for four modes.** The goal, workflow, team and build modes returned from the hook before the run-mode line was added. Fix: `withRunMode` wraps every mode that ends in a runnable prompt. *Status: fixed.*
3. **Empty done-list stops an autonomous run at once.** `[].every(...)` is true, so the loop reports done before any work. Fix: `loopStep` returns `blocked` for an empty done-list in autonomous mode. *Status: fixed.*
4. **Skill and code gate lists can drift.** The gate lives in two places. Fix: a test checks that every code gate label appears in SKILL.md, ignoring case. *Status: fixed.*
5. **Denied web search produced unsourced links.** A headless run listed companies from memory as if they were sources. Fix: SKILL.md step 6b says to label them unverified or ask for sources. *Status: fixed.*
6. **README understates the run log.** The README says the log holds the prompt and scores. The capture script stores every turn, including tool results, with redaction applied on a best-effort basis. Fix: rewrite the Run log section to list exactly what is stored and what is redacted. *Status: fixed (tested).*
7. **The gated-action regex misses `npm i`.** Fix: accept `i` as well as `install` and `add`. *Status: fixed.*
8. **Mixed-case gate phrasing.** SKILL.md writes the gate in lower case, the code in title case. Fix: the drift test compares case-insensitively. *Status: fixed.*
9. **Example validator is not called by the flow.** The skill has no step that pipes search results through `example-search.js`. Fix: add that step to 6b. *Status: fixed (tested).*
10. **Scorer floors are the only quality guard.** A long, keyword-stuffed prompt can clear 7/10. Fix: add fixture prompts to the test suite that must score below the gate. *Status: fixed (tested).*
11. **The autonomous loop has no persisted state.** A long build can lose track of the done-list across context resets. Fix: write the done-list and results to a file under the run directory and read it back each iteration. *Status: fixed (tested).*
12. **Run mode is not recorded by the hook.** The run log records the mode only if the skill remembers to log it. Fix: the hook records the chosen mode from the next user message. *Status: fixed (tested).*
13. **Plugin copies of scripts are hand-synced.** `plugin/` is generated, so a fix made in `scripts/` needs regenerating. The package check catches it, but only at commit time. Fix: run `package:plugin` in a pre-commit hook. *Status: fixed (tested).*
14. **Dead tests of a feature with no runtime path.** Some run-mode tests check text, not behaviour. Fix: replace text checks with the `run-loop` CLI tests. *Status: fixed (tested).*
15. **Headless runs cannot answer questions.** The protocol assumes an interactive user. Fix: document a `--skip` payload (already exercised manually) as the supported way to run the protocol headless. *Status: fixed (documented).*

## From the persona audits

Filled in below as each agent reports.

### Persona: first-time prompt writer (non-technical)

16. **Install steps do not say what to run from.** README install block assumes a folder layout and omits Node. Fix: copy-paste block from the repo root with a Node prerequisite. *Status: fixed (tested).*
17. **Hook errors are silent.** `reprompt-hook.js` swallows exceptions and exits 0, so the user sees nothing. Fix: on a caught error, emit a short `systemMessage` naming the failure. *Status: fixed (tested).*
18. **Bare `/reprompt` shows nothing on screen.** *Status: fixed (visible `systemMessage` added, test updated).*
19. **The first screen is a grade in developer terms.** "Weakest: verifiability, decomposition" and "below the target". Fix: plain labels, such as "Starting point 3.1 of 10. Still missing: how you'll know it worked." *Status: fixed (tested).*
20. **Questions have no visible end.** "There is no limit on questions." Fix: show "Round n of 3", make "Skip and use assumptions" the visible default. *Status: designed. Decision (user): no limit on questions, so no round cap. The visible round number (for example "Round 2") is the agreed compromise and is not built yet.*
21. **Expert vocabulary asked of the user.** "Technique" line, "source type", "fit score". Fix: choose silently, ask one plain example question. *Status: designed.*
22. **Run-mode labels use git terms.** "Branch", "merge to main", "done-list". Fix: plain labels such as "Do it all without asking" and "Check with me before anything public, deleted or paid". *Status: fixed (tested).*
23. **No guidance on what to do with the prompt.** "Run it now" could be read as "edit my project". Fix: one line under the code block: paste into any AI tool, or have Claude do it here. *Status: fixed (tested).*
24. **Logging to disk is not disclosed on first use.** Fix: a one-time `systemMessage` naming the log path and `REPROMPT_LOG=0`. *Status: fixed (tested).*
25. **Developer steps sit in the user guide.** Fix: split README into "Using /reprompt" and "For developers". *Status: designed.*

### Persona: power user (dashboard and insights)

26. **Keyboard users cannot reach the log file input.** The file input is `display:none` inside a label (`dashboard/reprompt-dashboard.html` ~33-34, 84-86). Fix: visually hide it (clip) so it stays focusable, or use a real button that calls `input.click()`. *Status: fixed (tested).*
27. **Keyboard focus is lost on live refresh.** `renderRows` rebuilds the table on every log change (~388-406), dropping focus to body. Fix: update rows in place, or restore focus to the same `data-run` row. *Status: fixed (tested).*
28. **Empty Insights card still renders.** `.ins-grid { display:grid }` overrides the `hidden` attribute (CSS ~65, JS ~313). Fix: `.ins-grid[hidden]{display:none}`. *Status: fixed (tested).*
29. **Unfinished runs are counted as finished, and "undefined" shows in the table.** A `latest-prompt` record sets `finished` but not rounds, technique or skipped (~194-196, shown ~401, 229, 235). Fix: a `provisional` flag, excluded from skip and technique stats, with "-" for missing rounds. *Status: fixed (tested).*
30. **Summary tiles ignore the filters.** `renderTiles` uses all runs while the table and chart use the filtered set (~283-291). Fix: pass the filtered set, or label the tiles "All runs". *Status: fixed (tested).*
31. **The chart is hard to read on a phone and relies on colour.** The SVG is 720 wide scaled to the container, so labels become about 5px. Before and After differ only by hue. Fix: HTML labels, a minimum font size, hollow markers for Before, date-with-time labels, and a per-point title. *Status: designed.*
32. **Small samples are shown with no caveat.** A trend comes from a single before/after pair, and one run gives an average gain like fifty runs do. Fix: show n on every figure, and hide trend arrows below 5 runs per side. *Status: designed.*
33. **Gain bars mislead on scale and direction.** Width is `|gain|*10` on a 0-100% track, and direction is colour only. Fix: a fixed 0-10 scale and a sign glyph. *Status: partly checked. The bars use a fixed 0-10 scale, which is correct. Direction is still colour only; a sign glyph is designed.*
34. **No token or cost view.** The log already records per-model usage including cache reads and writes, but nothing displays it. Fix: tokens-per-run and score-gain-per-1k-tokens tiles, with prices from a config file and labelled as estimates. Also surface the good/bad disagreement list from `reprompt-insights.js`. *Status: partly fixed. Tokens-per-run tile added from logged usage (estimate, cache tokens kept apart). Cost is open: it needs a price file, which is not in the repo yet.*
35. **Two parsers read the same log with different field names.** The dashboard reads coverage from `run.coverage`, the CLI from `run.beforeUse.coverage`, so one can silently report zero. The threshold 7 is hard-coded in three places, and the gate text hard-codes a version. Fix: one shared module, plus a test that both produce the same numbers. *Status: designed.*
36. **The local server hides real read errors and has no port-clash handling.** `dashboard/serve.js` shows "No runs yet" for any read error, starts listening on `require`, and has no `EADDRINUSE` handler. Fix: report only a missing file as empty, start the server only when run directly, and print a clear message on a busy port. *Status: fixed (tested).*

### Persona: team lead (team and build modes)

37. **The installed plugin is not stale (audit claim checked).** Verified: the plugin copy contains `withRunMode` and `run-loop.js` text after regeneration. *Status: fixed (verified: no change needed).*
38. **Team, build and workflow modes never compute the starting score.** Those builders do not call `evaluate`, so the model may invent a score. Fix: call `evaluate` and emit the same score line. *Status: fixed (tested).*
39. **Autonomous team runs are blocked on their first check.** The team brief has success criteria but no done-list. Fix: require a `## Done list` section of 3-8 checkable items in the team brief. *Status: fixed (tested).*
40. **Gated and step modes never report done.** *Status: fixed (every mode stops once the list passes; regression test added).*
41. **The gate depends on wording and is advisory.** `add react-router` is not caught, and no hook blocks Bash or Write calls. Fix: widen the verb list, require the action to name the exact command, and state in SKILL.md that the gate is advisory. A PreToolUse hook is the stronger option. *Status: fixed (tested).*
42. **The run-mode line is injected too early.** It says to ask after the prompt is delivered, which conflicts with "What next?". Fix: inject it only as the run-mode section's text, with "only after the user picks Run it now". *Status: fixed (tested).*
43. **Agent limits and output paths conflict.** The hook says 2-6 agents, the brief says 2-5, and templates write to `/tmp`, against the scratchpad rule. Fix: one limit, and paths built from the run id under a project or scratchpad folder. *Status: fixed (tested).*
44. **Build mode caps questions below the protocol.** Fix: point build mode at the protocol's question rounds. *Status: fixed (tested).*
45. **Team profile routing picks the wrong profile on mixed requests.** "launch the backend API" routes to marketing. Fix: pick the profile with the most keyword hits. *Status: fixed (tested).*
46. **The workflow command points at a script that does not exist in the user's project.** Fix: emit the absolute script path via `__dirname`. *Status: fixed (tested).*

### Persona: maintainer and contributor

47. **Five test files never run in CI.** `run-mode`, `run-loop`, `example-search`, `reprompt-gate` and `team-mode` are missing from the hand-written `test:reprompt` list. Fix: a glob, plus a guard that fails when a test file is not picked up. *Status: fixed (tested).*
48. **Every test is hand-listed in package.json.** Fix: one glob per group. *Status: fixed (tested).*
49. **Dev tooling ships inside the installed plugin.** The `validate-*` scripts land in the plugin folder. Fix: exclude `^validate-` in the generator, with a test. *Status: fixed (tested).*
50. **Benchmark runners overwrite tracked outputs.** `check:all` dirties the tree. Fix: write to a `--out` path under a gitignored folder. *Status: designed.*
51. **Dead exports in the generator.** `ensureInsideRepo` and `ensureInsidePlugin` are exported but not used. *Status: fixed (tested).*
52. **Inconsistent script naming.** Fix: one suffix per role, or a header in each file. *Status: designed.*
53. **No contributor docs for the scripts.** `CONTRIBUTING.md` is 154 bytes. Fix: add a script map and the regeneration step. *Status: fixed (tested).*
54. **Adding a run mode means editing several places.** Labels are duplicated in SKILL.md, README and code. Fix: generate the docs from `RUN_MODES` and add a drift test. *Status: designed.*
55. **Root `tests/` helpers are orphaned.** Fix: wire them as `live:*` scripts with a README note, or delete them. *Status: fixed (wired as live:check, live:summarize and measure:scorer).*
56. **`check:legacy` is a second, drifting pipeline.** Fix: fold it into `check` or delete it. *Status: designed.*

### Persona: QA (test quality)

57. **Weak test: the run-loop CLI test only matches the file name.** *Status: fixed (tested).*
58. **Weak test: the gate drift test is a substring check.** Fix: check the single sentence that lists the gated actions. *Status: fixed (tested).*
59. **Weak protocol tests are phrase pins.** Fix: behaviour tests, such as identical scores for identical input. *Status: designed.*
60. **A test shadows the section it claims to check.** Fix: reuse the sliced section. *Status: designed.*
61. **Missing test: gated and step runs reach done.** *Status: fixed.*
62. **Blocked requests reported as run.** *Status: fixed (decision is now hold).*
63. **Gate misses `rm -fr`, and flags "charge the battery".** *Status: fixed, with tests.*
64. **Dead code: `needsExamples` is never called by the hook.** Fix: wire the hook to it or delete it. *Status: fixed (tested).*
65. **Dead code: `parseRunMode` and `RUN_MODES[].detail` have no production caller.** *Status: fixed (tested).*
66. **Capture privacy test covers four shapes only.** *Status: fixed (tested).*
67. **No test of the scorer floors on real prompts.** Fix: run `evaluate()` over labelled prompts and assert the floors. *Status: fixed (tested).*

### Persona: privacy-conscious user

68. **README understates what is stored.** It lists prompts and scores, but the capture keeps every turn, tool results and reasoning. Fix: document it exactly, plus a `--purge <runId>` command. *Status: fixed (tested).*
69. **Log and database are world-readable.** *Status: fixed (directory 0700, file 0600, existing file tightened; tested).*
70. **Start, round and feedback events bypass redaction.** Fix: redact every event in one place inside `appendEvent`. *Status: fixed (tested).*
71. **Project memory stores secrets unmasked and sends them back to the model.** Fix: run the same patterns in `saveFact` and refuse on a match. *Status: fixed (tested).*
72. **Stripe live keys were not masked.** *Status: fixed (underscore form, tested).*
73. **Google keys, npm tokens and JWTs were not masked.** *Status: fixed (tested).*
74. **Passwords in URLs and Basic auth headers were not masked.** *Status: fixed (tested).*
75. **Keyword rule misses compound names and multi-word values.** Fix: the broader keyword pattern from the audit. *Status: fixed (tested).*
76. **Secrets in a tool call's input are stored in full.** Fix: when a call is flagged sensitive, store only the file path. *Status: fixed (tested).*
77. **Sensitive-file detection misses common secret files.** Fix: extend the pattern and test only file path and command. *Status: fixed (tested).*

### Found while measuring (new)

78. **The gate target sits above the average good prompt.** `npm run measure:scorer` shows the scorer separates labelled good and weak prompts (pairwise accuracy 0.997), but the mean score of the labelled good prompts is 4.7 against a gate of 7. The gate is set on purpose (it was calibrated on delivered prompts), so this is a decision for the team: either accept that most good prompts need questions, or recalibrate the threshold on fresh labels. *Status: decided (user): keep the gate at 7/10. Most good prompts will still get questions; no threshold change.*
