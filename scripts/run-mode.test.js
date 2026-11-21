"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { RUN_MODES, parseRunMode, gatedHits, decideAction, loopStep, runModeContextLine } = require("./run-mode");

test("three run modes, in the agreed order", () => {
  assert.deepEqual(RUN_MODES.map((m) => m.id), ["autonomous", "gated", "step"]);
});

test("parseRunMode accepts ids and labels, rejects others", () => {
  assert.equal(parseRunMode("autonomous"), "autonomous");
  assert.equal(parseRunMode(" Step by step "), "step");
  assert.equal(parseRunMode("Ask before critical actions"), "gated");
  assert.equal(parseRunMode("gated"), "gated");
  assert.equal(parseRunMode("yolo"), null);
  assert.equal(parseRunMode(""), null);
});

test("gated actions are detected for each agreed category", () => {
  assert.deepEqual(gatedHits("deploy to production now"), ["prod"]);
  assert.deepEqual(gatedHits("push the branch to main"), ["main"]);
  assert.deepEqual(gatedHits("merge feature into master"), ["main"]);
  assert.deepEqual(gatedHits("rm -rf build/"), ["delete"]);
  assert.deepEqual(gatedHits("npm install left-pad"), ["spend"]);
});

test("ordinary work is not gated", () => {
  assert.deepEqual(gatedHits("write the parser and run the tests on a feature branch"), []);
  assert.deepEqual(gatedHits("add a button to the login page"), []);
});

test("gated mode asks before a gated action, autonomous runs it", () => {
  assert.equal(decideAction("gated", "push to main"), "ask");
  assert.equal(decideAction("autonomous", "push to main"), "run");
  assert.equal(decideAction("gated", "write a file"), "run");
  assert.equal(decideAction("step", "push to main"), "run");
});

test("loop continues until the done-list passes, then stops", () => {
  const done = ["home page", "tests"];
  assert.deepEqual(loopStep("autonomous", done, { "home page": true }, "write code").status, "continue");
  assert.equal(loopStep("autonomous", done, { "home page": true, tests: true }, "write code").status, "done");
});

test("loop stops and asks on a gated action in gated mode", () => {
  const r = loopStep("gated", ["x"], {}, "merge to main");
  assert.equal(r.status, "ask");
  assert.match(r.reason, /main/);
});

test("context line lists all three modes and the gated actions", () => {
  const line = runModeContextLine();
  assert.match(line, /Autonomous loop/);
  assert.match(line, /Ask before critical actions/);
  assert.match(line, /Step by step/);
  assert.match(line, /Production deploys or prod data/);
});

test("hook context carries the run-mode question on every /reprompt prompt", () => {
  const { buildOutput } = require("./reprompt-hook");
  const ctx = buildOutput("/reprompt write a poem about autumn", {}, "r9").hookSpecificOutput.additionalContext;
  assert.match(ctx, /Run mode \(after the final prompt/);
  assert.ok(!/Example search/.test(ctx));
});

test("hook context adds the example search for few-shot problems", () => {
  const { buildOutput } = require("./reprompt-hook");
  const ctx = buildOutput("/reprompt classify each food log entry as healthy or not", {}, "r10").hookSpecificOutput.additionalContext;
  assert.match(ctx, /Example search/);
  assert.match(ctx, /Run mode \(after the final prompt/);
});

test("SKILL.md protocol carries the run-mode question and the example search step", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const skill = fs.readFileSync(path.join(__dirname, "..", "SKILL.md"), "utf8");
  assert.match(skill, /### The run mode \(after "Run it now"\)/);
  assert.match(skill, /"Autonomous loop"/);
  assert.match(skill, /"Ask before critical actions"/);
  assert.match(skill, /"Step by step"/);
  assert.match(skill, /6b\. \*\*Search for real examples/);
  assert.match(skill, /never show a suggestion without its link/);
});
