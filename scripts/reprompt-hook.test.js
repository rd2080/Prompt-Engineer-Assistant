"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildOutput } = require("./reprompt-hook");
const { evaluate, formatReport, thresholdFromEnv } = require("./reprompt-score");

test("hook is silent for anything that is not the /reprompt command", () => {
  for (const prompt of ["reprompt this: fix it", "Reprompt: fix it", "please /reprompt it", "fix the bug", "", undefined]) {
    assert.equal(buildOutput(prompt), null, JSON.stringify(prompt));
  }
});

test("hook scores the text after /reprompt and shows it to the user first", () => {
  const out = buildOutput("/reprompt add a way to save results so I can look at them later");
  assert.match(out.systemMessage, /computed by script/);
  assert.match(out.systemMessage, /\/10/);
  assert.match(out.hookSpecificOutput.additionalContext, /RE-PROMPT PROTOCOL START/);
  assert.match(out.hookSpecificOutput.additionalContext, /below the target/);
});

test("hook also accepts the plugin-qualified command name the slash menu shows", () => {
  for (const prompt of ["/reprompter:reprompter fix the thing in the file", "/reprompter:reprompt fix the thing in the file", "/prompt-engineer-assistant:reprompter fix the thing in the file"]) {
    assert.match(buildOutput(prompt).systemMessage, /computed by script/, prompt);
  }
  assert.equal(buildOutput("/reprompterx fix it"), null);
  assert.equal(buildOutput("/reprompter:other fix it"), null);
});

test("hook handles /reprompt with no text", () => {
  const out = buildOutput("/reprompt");
  assert.match(out.systemMessage, /Type your rough prompt after \/reprompt/);
  assert.match(out.hookSpecificOutput.additionalContext, /no prompt text/);
});

test("vague prompt scores below the target and a detailed one reaches it", () => {
  assert.equal(evaluate("make it better").good, false);
  const detailed = [
    "Add a --save flag to cli.py so average and percent append results to ~/.calc_history.jsonl.",
    "- Save only successful calculations; never save failures.",
    "- Add a history subcommand with --limit 5 and --json.",
    "- Tests must verify save, no-save on failure, and the corrupt-line case; the suite should pass.",
    "- First add the flag, then the history command, then tests.",
    "- Do not change calc.py; standard library only.",
  ].join("\n");
  assert.equal(evaluate(detailed).good, true);
  assert.match(formatReport(evaluate(detailed)), /GOOD ENOUGH/);
});

test("threshold comes from REPROMPT_THRESHOLD and falls back to 7", () => {
  assert.equal(thresholdFromEnv({}), 7);
  assert.equal(thresholdFromEnv({ REPROMPT_THRESHOLD: "9" }), 9);
  assert.equal(thresholdFromEnv({ REPROMPT_THRESHOLD: "abc" }), 7);
});

test("a templated prompt with no concrete detail reaches 7 but fails the specificity floor", () => {
  const template = [
    "## Role", "You are a helpful assistant.", "",
    "## Task", "Recommend skills for the user.", "",
    "## Rules", "- You must only use official skills.", "- Never invent a skill.", "- Do not guess.", "",
    "## How to check it works", "- Verify every skill exists.", "- Check each answer matches the request.", "- Ensure the output is clear.", "",
    "First read the request. Then recommend. Finally verify.",
  ].join("\n");
  const result = evaluate(template);
  assert.ok(result.overall >= 7, `score ${result.overall}`);
  assert.equal(result.good, false);
  assert.ok(result.blockers.some((b) => /specificity/.test(b)));
  assert.match(formatReport(result), /NEEDS MORE DETAIL.*specificity/);
  assert.equal(evaluate(template, 7, { minDimension: 0, minSpecificity: 0 }).good, true);
});

test("floors come from the environment and fall back to 3 and 5", () => {
  const { floorFromEnv } = require("./reprompt-score");
  assert.equal(floorFromEnv("REPROMPT_MIN_DIMENSION", 3, {}), 3);
  assert.equal(floorFromEnv("REPROMPT_MIN_DIMENSION", 3, { REPROMPT_MIN_DIMENSION: "6" }), 6);
  assert.equal(floorFromEnv("REPROMPT_MIN_DIMENSION", 3, { REPROMPT_MIN_DIMENSION: "abc" }), 3);
});
