"use strict";
// Pins the gate on real prompts, not just canned drafts: floors block buzzword-only
// text, and a concrete prompt passes only once it has steps (decomposition floor).
const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluate } = require("./reprompt-score");

const FLOORS = { minDimension: 3, minSpecificity: 5 };

const buzzwords = "Build a robust, scalable, secure, high-quality, best-practice, production-ready, user-friendly solution. Make sure everything is great, the output is excellent, and the result is perfect. Clear structure, clear constraints, clear format, verifiable, testable outcomes.";

const concrete = `Role: a Node.js engineer on the scripts/ folder of this repo.
Task: add a --json flag to scripts/reprompt-score.js that prints the evaluation object instead of the table.
Why this matters: the dashboard reads scores from the log, and a stable JSON output lets it skip parsing the table.
Rules: keep the default table output unchanged; use no new dependencies; do not edit plugin/.
Output format: the same file, plus one test in scripts/reprompt-score.test.js.
How to check it works: run node scripts/reprompt-score.js --text "fix the bug" --json and parse the output as JSON; run npm run test:reprompt and it passes.`;

const withSteps = `${concrete.replace("Output format:", "Steps:\n1. Read how scripts/reprompt-score.js formats its table.\n2. Add the --json branch next to the table branch.\n3. Add one test in scripts/reprompt-score.test.js.\nOutput format:")}`;

test("buzzword-only text is blocked by the floors even though keywords lift the total", () => {
  const e = evaluate(buzzwords, 7, FLOORS);
  assert.equal(e.good, false);
  assert.ok(e.blockers.some((b) => /specificity/.test(b)));
});

test("a concrete prompt without steps is blocked on decomposition", () => {
  const e = evaluate(concrete, 7, FLOORS);
  assert.equal(e.good, false);
  assert.ok(e.blockers.some((b) => /decomposition/.test(b)), e.blockers.join("; "));
});

test("the same concrete prompt with numbered steps passes the gate", () => {
  const e = evaluate(withSteps, 7, FLOORS);
  assert.equal(e.good, true, e.blockers.join("; "));
  assert.deepEqual(e.blockers, []);
});
