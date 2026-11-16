"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseWorkflow, buildWorkflowContext } = require("./workflow-mode");
const { buildOutput } = require("./reprompt-hook");
const { buildWorkflowCommand } = require("./workflow-command");

test("parseWorkflow", () => {
  assert.deepEqual(parseWorkflow("--workflow x"), { arg: "x" });
  assert.deepEqual(parseWorkflow("--workflow"), { arg: "" });
  assert.equal(parseWorkflow("--workflows x"), null);
  assert.equal(parseWorkflow("write an email"), null);
});

const task = "audit every API route and write a report";

test("hook output has WORKFLOW MODE, run id and the real command", () => {
  const out = buildOutput(`/reprompt --workflow ${task}`, {}, "run-w1", "/tmp");
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.ok(ctx.startsWith("RE-PROMPT PROTOCOL START"));
  assert.match(ctx, /WORKFLOW MODE/);
  assert.match(ctx, /run-w1/);
  assert.ok(out.systemMessage);
  const packet = buildWorkflowCommand(task);
  assert.ok(packet.command);
  assert.ok(ctx.includes(packet.command));
  assert.match(ctx, /spends the user's model usage/);
});

test("empty text after --workflow asks for the task", () => {
  const out = buildWorkflowContext("", 7, "r");
  assert.match(out.hookSpecificOutput.additionalContext, /no prompt text/);
  const viaHook = buildOutput("/reprompt --workflow", {}, "r", "/tmp");
  assert.match(viaHook.hookSpecificOutput.additionalContext, /no prompt text/);
});

test("ordinary prompts are unchanged", () => {
  const out = buildOutput("/reprompt write an email to my boss", {}, "r", "/tmp");
  assert.doesNotMatch(out.hookSpecificOutput.additionalContext, /WORKFLOW MODE/);
});
