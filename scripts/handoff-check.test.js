"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { handoffDecision, REASON } = require("./handoff-check");

const user = (text) => ({ type: "user", message: { role: "user", content: text } });
const reply = (...blocks) => ({ type: "assistant", message: { role: "assistant", content: blocks } });
const text = (t) => ({ type: "text", text: t });
const ask = (q) => ({ type: "tool_use", name: "AskUserQuestion", input: { questions: [{ question: q }] } });
let n = 0;
const file = () => require("node:path").join(require("node:os").tmpdir(), `handoff-${process.pid}-${n++}.jsonl`);
const run = (entries, extra = {}) => {
  const p = file();
  require("node:fs").writeFileSync(p, entries.map((e) => JSON.stringify(e)).join("\n"));
  return handoffDecision({ transcript_path: p, ...extra });
};

test("a delivered prompt with no What next form is sent back once", () => {
  const d = run([user("/reprompt x"), reply(text("Score: 2 -> 8\n```\nprompt\n```\nBefore you use this\n- Examples: none"))]);
  assert.equal(d.decision, "block");
  assert.equal(d.reason, REASON);
});

test("a delivered prompt followed by the What next form is allowed", () => {
  const d = run([user("/reprompt x"), reply(text("Before you use this\n- none"), ask("What next?"))]);
  assert.equal(d, null);
});

test("the plain-text fallback for headless runs counts as the form", () => {
  const d = run([user("/reprompt x"), reply(text("Before you use this\n- none\n\n**What next?**\n1. Run it now"))]);
  assert.equal(d, null);
});

test("a delivered prompt in the plain sections without the Before you use this heading is still checked", () => {
  const d = run([user("/reprompt x"), reply(text("```\n## Role\n\nA dev.\n\n## Task\n\nDo it.\n```"))]);
  assert.equal(d.decision, "block");
});

test("no delivered prompt in this turn means nothing to check", () => {
  const d = run([user("/reprompt x"), reply(text("How should I run this?"))]);
  assert.equal(d, null);
});

test("the run-mode form after Run it now is not treated as a missing handoff", () => {
  const d = run([user("Run it now"), reply(ask("How should I run this?"))]);
  assert.equal(d, null);
});

test("a second stop in the same turn is always allowed", () => {
  const d = run([user("/reprompt x"), reply(text("Before you use this\n- none"))], { stop_hook_active: true });
  assert.equal(d, null);
});

test("an unreadable or missing transcript never blocks", () => {
  assert.equal(handoffDecision({ transcript_path: "/nonexistent/file.jsonl" }), null);
  assert.equal(handoffDecision({}), null);
});
