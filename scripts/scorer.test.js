"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { scorePrompt, scoreDecomposition, scoreConstraints, scoreVerifiability } = require("./scorer");
const { measure } = require("../tests/measure-scorer");

const roughPrompt = "uhh build a crypto dashboard, maybe coingecko data, add caching, test it too";

test("scores rough prompt below the good-enough target", () => {
  assert.ok(scorePrompt(roughPrompt).overall < 5);
});

test("scores structured prompts higher than rough prompts", () => {
  const structured = `
# Role
Senior full-stack engineer.

# Task
Implement rate limiting in server/routes/auth.js and server/tests/auth.test.js.

# Constraints
- Must preserve existing package scripts.
- Never persist prompt text.
- Only write telemetry metadata.

# Success criteria
1. npm run test:auth passes.
2. npm run check should return exit 0.
3. Assert no raw "crypto dashboard" text appears in cache files.
`;
  const low = scorePrompt(roughPrompt);
  const high = scorePrompt(structured);

  assert.ok(high.overall >= 7);
  assert.ok(high.overall > low.overall);
});

test("a very short prompt gets a neutral decomposition score, not a free high one", () => {
  assert.equal(scoreDecomposition("fix the bug"), 5);
});

test("output and size limits count as constraints", () => {
  assert.ok(scoreConstraints("Return exactly 5 bullets, at most 20 words each.") > 0);
  assert.ok(scoreConstraints("make it nice") === 0);
});

test("confirm and ensure count as verification language", () => {
  assert.ok(scoreVerifiability("Confirm the output has 3 rows.") > 0);
});

// The labelled sets hold prompts a person would call well specified ("good") or
// vague ("weak"). The scorer is a text heuristic, so we check that it ranks them
// correctly and keeps a clear gap, not that it matches a human exactly.
// Known limit: very short but precise prompts ("Sort this list ...") can score
// close to vague ones, because there is little text to measure.
for (const name of ["scorer-labeled-prompts", "scorer-holdout-prompts"]) {
  test(`scorer separates good from weak prompts (${name})`, () => {
    const result = measure(require(`../tests/fixtures/${name}.json`));

    assert.ok(result.pairwiseAccuracy >= 0.95, `pairwise accuracy ${result.pairwiseAccuracy}`);
    assert.ok(result.meanGood - result.meanWeak >= 2.5, `gap ${result.meanGood - result.meanWeak}`);
    assert.ok(result.maxWeak < 3, `a weak prompt scored ${result.maxWeak}`);
  });
}
