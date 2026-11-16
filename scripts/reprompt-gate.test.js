"use strict";

// Guards the /reprompt gate: a high overall score is not enough on its own.
// Each canned draft is run through the same evaluate() the score script uses.

const assert = require("node:assert/strict");
const test = require("node:test");
const { evaluate, formatReport } = require("./reprompt-score");

const GENERIC_TEMPLATE = [
  "## Role", "You are a helpful assistant.", "",
  "## Task", "Recommend skills for the user.", "",
  "## Rules", "- You must only use official skills.", "- Never invent a skill.", "- Do not guess.", "",
  "## How to check it works", "- Verify every skill exists.", "- Check each answer matches the request.", "- Ensure the output is clear.", "",
  "First read the request. Then recommend. Finally verify.",
].join("\n");

const CONCRETE = [
  "## Role", "You are a CLI tool author working in Node.js 22.", "",
  "## Task",
  "Add a --save flag to cli.py so average and percent append results to ~/.calc_history.jsonl.", "",
  "## Rules",
  "- Save only successful calculations; never save failures.",
  "- Add a history subcommand with --limit 5 and --json.",
  "- Do not change calc.py; standard library only.", "",
  "## How to check it works",
  "- Tests must verify save, no-save on failure, and the corrupt-line case; the suite should pass.",
  "- First add the flag, then the history command, then tests.",
].join("\n");

const CASES = [
  { name: "generic template: high score, no detail", text: GENERIC_TEMPLATE, good: false, blocker: /specificity/ },
  { name: "concrete prompt passes", text: CONCRETE, good: true },
  { name: "one weak dimension blocks a high score", text: CONCRETE.replace(/^.*(verify|check|test|pass).*$/gim, "- Keep it tidy."), good: false, blocker: /verifiability/ },
  { name: "vague one-liner is not good", text: "make it better", good: false },
];

for (const c of CASES) {
  test(`gate: ${c.name}`, () => {
    const r = evaluate(c.text);
    assert.equal(r.good, c.good, `score ${r.overall}, dimensions ${JSON.stringify(r.dimensions)}, blockers ${r.blockers}`);
    if (c.blocker) assert.ok(r.blockers.some((b) => c.blocker.test(b)), `blockers: ${r.blockers}`);
  });
}

test("gate: the template really does reach the overall target (so only the floors stop it)", () => {
  assert.ok(evaluate(GENERIC_TEMPLATE).overall >= 7);
});

test("gate: the verdict line says which dimension blocks", () => {
  assert.match(formatReport(evaluate(GENERIC_TEMPLATE)), /reached 7, but specificity/);
});

test("gate: floors can be loosened for experiments", () => {
  assert.equal(evaluate(GENERIC_TEMPLATE, 7, { minDimension: 0, minSpecificity: 0 }).good, true);
});
