"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { RUN_MODES, gatedHits, decideAction, loopStep, runModeContextLine } = require("./run-mode");

test("three run modes, in the agreed order", () => {
  assert.deepEqual(RUN_MODES.map((m) => m.id), ["autonomous", "gated", "step"]);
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
  assert.equal(loopStep("autonomous", done, { "home page": true, tests: true }, "write code").status, "continue");
  const proven = { "home page": "3 pages checked", tests: "npm test: 25 pass" };
  assert.equal(loopStep("autonomous", done, { "home page": true, tests: true }, "write code", proven).status, "done");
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

test("the run-check line gives the absolute run-loop path and the done-list source", () => {
  const path = require("node:path");
  const line = runModeContextLine();
  const abs = path.join(__dirname, "run-loop.js");
  assert.ok(line.includes(`node "${abs}"`), "absolute run-loop path present");
  assert.ok(require("node:fs").existsSync(abs), "the path points at a real file");
  assert.match(line, /How to check it works/);
});

test("hook context carries the run-mode question on every /reprompt prompt", () => {
  const { buildOutput } = require("./reprompt-hook");
  const ctx = buildOutput("/reprompt write a poem about autumn", {}, "r9").hookSpecificOutput.additionalContext;
  assert.match(ctx, /Run mode \(required: after the user picks Run it now/);
  assert.ok(!/Example search/.test(ctx));
});

test("hook context adds the example search for few-shot problems", () => {
  const { buildOutput } = require("./reprompt-hook");
  const ctx = buildOutput("/reprompt classify each food log entry as healthy or not", {}, "r10").hookSpecificOutput.additionalContext;
  assert.match(ctx, /Example search/);
  assert.match(ctx, /Run mode \(required: after the user picks Run it now/);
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

test("gate table: gated phrasings are caught and ordinary ones are not", () => {
  const gated = [
    ["ship the new build to production", "prod"],
    ["deploy to prod tonight", "prod"],
    ["update the live db schema", "prod"],
    ["git push origin main", "main"],
    ["push the branch to main", "main"],
    ["merge feature into master", "main"],
    ["rm -rf dist", "delete"],
    ["drop table users", "delete"],
    ["npm i express", "spend"],
    ["pip install requests", "spend"],
  ];
  for (const [text, id] of gated) assert.ok(gatedHits(text).includes(id), `expected ${id} for: ${text}`);
  const ordinary = [
    "product page copy update",
    "write the parser and run the tests",
    "push the feature branch to origin/feature-x",
    "add a button to the login page",
    "summarize the meeting notes",
  ];
  for (const text of ordinary) assert.deepEqual(gatedHits(text), [], `unexpected gate for: ${text}`);
});

test("hook runs as a child process from a JSON payload, as Claude Code calls it", () => {
  const { spawnSync } = require("node:child_process");
  const hook = path.join(__dirname, "reprompt-hook.js");
  const run = (prompt) => {
    const r = spawnSync(process.execPath, [hook], { input: JSON.stringify({ prompt, session_id: "t", cwd: __dirname }), encoding: "utf8", env: { ...process.env, REPROMPT_MEMORY: "0", REPROMPT_LOG: path.join(require("node:os").tmpdir(), `rp-${Date.now()}.log`) } });
    assert.equal(r.status, 0);
    return JSON.parse(r.stdout.trim()).hookSpecificOutput.additionalContext;
  };
  const plain = run("/reprompt build a portfolio website");
  assert.match(plain, /RE-PROMPT PROTOCOL START/);
  assert.match(plain, /Run mode \(required: after the user picks Run it now/);
  assert.doesNotMatch(plain, /Example search/);
  const few = run("/reprompt classify each food log entry as healthy or not");
  assert.match(few, /Example search/);
});

test("hook is silent for a non-reprompt prompt", () => {
  const { spawnSync } = require("node:child_process");
  const r = spawnSync(process.execPath, [path.join(__dirname, "reprompt-hook.js")], { input: JSON.stringify({ prompt: "hello" }), encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), "");
});
