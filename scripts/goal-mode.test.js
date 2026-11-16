"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { parseGoal, buildGoalContext } = require("./goal-mode");
const { buildOutput } = require("./reprompt-hook");

test("parseGoal", () => {
  assert.deepStrictEqual(parseGoal("--goal x"), { arg: "x" });
  assert.deepStrictEqual(parseGoal("--goal"), { arg: "" });
  assert.strictEqual(parseGoal("--goals x"), null);
  assert.strictEqual(parseGoal("write a poem"), null);
});

test("hook output for --goal", () => {
  const out = buildOutput("/reprompt --goal ship the login fix with tests", {}, "run-abc");
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.ok(ctx.startsWith("RE-PROMPT PROTOCOL START"));
  assert.ok(ctx.includes("GOAL MODE"));
  assert.ok(ctx.includes("run-abc"));
  assert.ok(out.systemMessage);
  assert.match(ctx, /do not rewrite it\): \/goal /);
  assert.ok(ctx.includes("ship the login fix with tests"));
});

test("empty goal asks the user", () => {
  const out = buildGoalContext("", 7, "r1");
  assert.match(out.hookSpecificOutput.additionalContext, /what the goal is/);
  assert.ok(!out.hookSpecificOutput.additionalContext.includes("GOAL MODE:"));
});

test("high-risk goal is blocked", () => {
  const ctx = buildGoalContext("deploy to prod now", 7, "r2").hookSpecificOutput.additionalContext;
  assert.match(ctx, /BLOCKED/);
});

test("ordinary prompts unchanged", () => {
  const out = buildOutput("/reprompt write a poem about autumn", {}, "r3");
  assert.ok(!out.hookSpecificOutput.additionalContext.includes("GOAL MODE"));
});
