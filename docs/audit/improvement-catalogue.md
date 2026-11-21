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
6. **README understates the run log.** The README says the log holds the prompt and scores. The capture script stores every turn, including tool results, with redaction applied on a best-effort basis. Fix: rewrite the Run log section to list exactly what is stored and what is redacted. *Status: designed (next round).*
7. **The gated-action regex misses `npm i`.** Fix: accept `i` as well as `install` and `add`. *Status: fixed.*
8. **Mixed-case gate phrasing.** SKILL.md writes the gate in lower case, the code in title case. Fix: the drift test compares case-insensitively. *Status: fixed.*
9. **Example validator is not called by the flow.** The skill has no step that pipes search results through `example-search.js`. Fix: add that step to 6b. *Status: designed.*
10. **Scorer floors are the only quality guard.** A long, keyword-stuffed prompt can clear 7/10. Fix: add fixture prompts to the test suite that must score below the gate. *Status: designed.*
11. **The autonomous loop has no persisted state.** A long build can lose track of the done-list across context resets. Fix: write the done-list and results to a file under the run directory and read it back each iteration. *Status: designed.*
12. **Run mode is not recorded by the hook.** The run log records the mode only if the skill remembers to log it. Fix: the hook records the chosen mode from the next user message. *Status: designed.*
13. **Plugin copies of scripts are hand-synced.** `plugin/` is generated, so a fix made in `scripts/` needs regenerating. The package check catches it, but only at commit time. Fix: run `package:plugin` in a pre-commit hook. *Status: designed.*
14. **Dead tests of a feature with no runtime path.** Some run-mode tests check text, not behaviour. Fix: replace text checks with the `run-loop` CLI tests. *Status: partly fixed (CLI tests added).*
15. **Headless runs cannot answer questions.** The protocol assumes an interactive user. Fix: document a `--skip` payload (already exercised manually) as the supported way to run the protocol headless. *Status: designed.*

## From the persona audits

Filled in below as each agent reports.
