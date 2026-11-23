"use strict";

// The portfolio prompt that was wrongly marked zero-shot must now trigger the
// reference and example-search lines. Common, self-contained tasks must not.
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildOutput } = require("./reprompt-hook");
const { looksLikeFewShot } = require("./example-search");
const { evaluate, FINAL_FLOORS } = require("./reprompt-score");
const { scorePrompt } = require("./scorer");

const PORTFOLIO =
  "I want you to make me a portfolio website for the roles that I am going to apply which is an AI engineer. " +
  "The home page of that portfolio should have a 3d design. Something like which is a homescreen of google antigravity and all. " +
  "It should look similar to other portfolio websites in this domain and industry. Make the complete website for me to judge";
const TAGLINE = "Write a one-line tagline for my coffee shop called Bean There.";

const quietEnv = { ...process.env, REPROMPT_LOG: "0" };
const contextOf = (prompt) => buildOutput(`/reprompt ${prompt}`, quietEnv, "trigger-test", process.cwd()).hookSpecificOutput.additionalContext;

test("the portfolio prompt triggers the example search", () => {
  assert.equal(looksLikeFewShot(PORTFOLIO), true);
});

test("the portfolio prompt gets the never-zero-shot reference line", () => {
  const ctx = contextOf(PORTFOLIO);
  assert.match(ctx, /Reference material detected \(by script\)/);
  assert.match(ctx, /Example search \(only if the chosen technique is one-shot or few-shot/);
});

test("a common self-contained task gets neither trigger", () => {
  assert.equal(looksLikeFewShot(TAGLINE), false);
  const ctx = contextOf(TAGLINE);
  assert.doesNotMatch(ctx, /Reference material detected/);
  assert.doesNotMatch(ctx, /Example search \(only if/);
});

test("'similar to' with no plural noun after it does not trigger", () => {
  assert.equal(looksLikeFewShot("fix the bug similar to the last one"), false);
});

test("final prompts face the stricter verifiability and specificity floors", () => {
  const text = "Write a one-line tagline for my coffee shop called Bean There. Give 5 options.";
  const { dimensions } = scorePrompt(text);
  const final = evaluate(text, 7, FINAL_FLOORS);
  if (dimensions.verifiability < 5) {
    assert.equal(final.good, false, "a weak success check must block a final prompt");
    assert.ok(final.blockers.some((b) => b.startsWith("verifiability")));
  }
  if (dimensions.specificity < 6) {
    assert.ok(final.blockers.some((b) => b.startsWith("specificity")));
  }
});

test("the start score keeps the plain floors for the user's raw request", () => {
  const start = evaluate(TAGLINE);
  assert.equal(start.minDimension, 3);
  assert.equal(start.minSpecificity, 5);
});
