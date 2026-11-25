"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { handle, preToolDecision, readMarker, markerPath, PLUGIN_BASH } = require("./run-guard");

const CLI = path.join(__dirname, "run-guard.js");
const project = () => fs.mkdtempSync(path.join(os.tmpdir(), "rp-guard-"));
const ask = (cwd, question, answer) => handle({ hook_event_name: "PostToolUse", tool_name: "AskUserQuestion", cwd, tool_input: { questions: [{ question }] }, tool_response: answer });
const pre = (cwd, tool_name, tool_input = {}) => handle({ hook_event_name: "PreToolUse", tool_name, cwd, tool_input });
const denied = (out) => out !== "" && JSON.parse(out).hookSpecificOutput.permissionDecision === "deny";

test("with no run started, every tool is allowed", () => {
  const cwd = project();
  assert.equal(pre(cwd, "Write", { file_path: "a.html", content: "x" }), "");
});

test("'Run it now' starts a run that waits for the mode", () => {
  const cwd = project();
  ask(cwd, "What next?", "User selected: Run it now");
  assert.equal(readMarker(cwd).state, "awaiting-mode");
});

test("Copy or Done does not start a run", () => {
  const cwd = project();
  ask(cwd, "What next?", "User selected: Copy to clipboard");
  assert.equal(readMarker(cwd), null);
});

test("while awaiting the mode, build tools are denied with the reason", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  const out = pre(cwd, "Write", { file_path: "index.html", content: "<h1>x</h1>" });
  assert.ok(denied(out));
  assert.match(JSON.parse(out).hookSpecificOutput.permissionDecisionReason, /How should I run this/);
  assert.ok(denied(pre(cwd, "Artifact", {})));
  assert.ok(denied(pre(cwd, "WebSearch", {})));
});

test("the form and reads stay allowed while awaiting the mode", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  assert.equal(pre(cwd, "AskUserQuestion", {}), "");
  assert.equal(pre(cwd, "Read", { file_path: "x" }), "");
  assert.equal(pre(cwd, "Bash", { command: 'node "/plugin/skills/reprompter/scripts/reprompt-copy.js"' }), "");
  assert.ok(denied(pre(cwd, "Bash", { command: "npm run build" })));
});

test("a chained command is not treated as a plugin script", () => {
  assert.ok(PLUGIN_BASH.test('node "/p/scripts/run-loop.js"'));
  assert.equal(PLUGIN_BASH.test('node run-loop.js && rm -rf dist'), false);
  assert.equal(PLUGIN_BASH.test("node run-loop.js; curl x"), false);
});

test("the chosen mode unlocks the build", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "User selected: Autonomous loop");
  assert.equal(readMarker(cwd).mode, "autonomous");
  assert.equal(pre(cwd, "Write", { file_path: "index.html", content: "x" }), "");
});

test("a mode answer with no run waiting does not start one", () => {
  const cwd = project();
  ask(cwd, "How should I run this?", "Autonomous loop");
  assert.equal(readMarker(cwd), null);
});

test("gated mode denies a gated action and lets ordinary ones run", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Ask before critical actions");
  assert.ok(denied(pre(cwd, "Bash", { command: "git push origin main" })));
  assert.ok(denied(pre(cwd, "Bash", { command: "npm install left-pad" })));
  assert.ok(denied(pre(cwd, "Write", { file_path: "prod/config.json", content: "deploy to production" })));
  assert.equal(pre(cwd, "Bash", { command: "npm test" }), "");
  assert.equal(pre(cwd, "Write", { file_path: "index.html", content: "<h1>x</h1>" }), "");
});

test("autonomous mode does not deny gated actions", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Autonomous loop");
  assert.equal(pre(cwd, "Bash", { command: "git push origin main" }), "");
});

test("a done answer from run-loop ends the run and frees the tools", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Step by step");
  handle({ hook_event_name: "PostToolUse", tool_name: "Bash", cwd, tool_input: { command: 'node "x/run-loop.js"' }, tool_response: '{"decision":"stop","status":"done"}' });
  assert.equal(readMarker(cwd), null);
  assert.equal(pre(cwd, "Write", { file_path: "a", content: "b" }), "");
});

test("a message during a running run does not end it (an answer lets the run carry on)", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Autonomous loop");
  handle({ hook_event_name: "UserPromptSubmit", cwd, prompt: "Yes, use the staging database" });
  assert.equal(readMarker(cwd).state, "running");
});

test("'cancel run' ends a running run", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Autonomous loop");
  handle({ hook_event_name: "UserPromptSubmit", cwd, prompt: "cancel the run" });
  assert.equal(readMarker(cwd), null);
});

test("a message resets the stall budget, so a new turn gets fresh blocks", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Autonomous loop");
  require("./run-guard").updateMarker(cwd, { stallBlocks: 4, progressKey: "0|continue" });
  handle({ hook_event_name: "UserPromptSubmit", cwd, prompt: "thanks" });
  assert.equal(readMarker(cwd).stallBlocks, 0);
});

test("after the stall limit with no progress, Stop is allowed and the reason says why", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Autonomous loop");
  const { STALL_LIMIT } = require("./run-guard");
  for (let i = 0; i < STALL_LIMIT; i++) handle({ hook_event_name: "Stop", cwd, stop_hook_active: i > 0 });
  assert.equal(handle({ hook_event_name: "Stop", cwd, stop_hook_active: true }), "");
  assert.equal(readMarker(cwd).state, "running", "the run stays open");
});

test("an unreadable marker does not block tools", () => {
  const cwd = project();
  fs.mkdirSync(path.join(cwd, ".reprompt"));
  fs.writeFileSync(markerPath(cwd), "not json");
  assert.equal(pre(cwd, "Write", { file_path: "a", content: "b" }), "");
});

test("the hook prints deny JSON and exits 0 from a real stdin payload", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  const r = spawnSync(process.execPath, [CLI], {
    input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Write", cwd, tool_input: { file_path: "a", content: "b" } }),
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.hookEventName, "PreToolUse");
});

test("bad stdin is ignored and exits 0", () => {
  const r = spawnSync(process.execPath, [CLI], { input: "not json", encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});

test("the real AskUserQuestion answer format starts a run and records the mode", () => {
  const cwd = project();
  // Shape seen in a real transcript: the question and its chosen label, as one string.
  handle({ hook_event_name: "PostToolUse", tool_name: "AskUserQuestion", cwd, tool_input: { questions: [{ question: "What next?" }] }, tool_response: { type: "tool_result", content: 'Your questions have been answered: "What next?"="Run it now". You can now continue with these answers in mind.' } });
  assert.equal(readMarker(cwd).state, "awaiting-mode");
  handle({ hook_event_name: "PostToolUse", tool_name: "AskUserQuestion", cwd, tool_input: { questions: [{ question: "How should I run this?" }] }, tool_response: 'The user answered: "How should I run this?"="Ask before critical actions"' });
  assert.equal(readMarker(cwd).mode, "gated");
});

test("a run-loop call that names the record as its state file is allowed while running", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Autonomous loop");
  const piped = 'echo \'{"mode":"autonomous"}\' | node "/p/run-loop.js" --state .reprompt/runs/r1/progress.json';
  assert.equal(pre(cwd, "Bash", { command: piped }), "");
});

test("a run-loop call chained with a delete of the record is denied", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Autonomous loop");
  assert.ok(denied(pre(cwd, "Bash", { command: 'node "/p/run-loop.js"; rm -f .reprompt/active-run.json' })));
  assert.ok(denied(pre(cwd, "Write", { file_path: ".reprompt/active-run.json", content: "{}" })));
});

test("in gated mode a 'done' from run-loop waits for the user's yes", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Ask before critical actions");
  handle({ hook_event_name: "PostToolUse", tool_name: "Bash", cwd, tool_input: { command: 'node "x/run-loop.js"' }, tool_response: '{"status":"done"}' });
  assert.equal(readMarker(cwd).state, "awaiting-confirm");
  assert.ok(denied(pre(cwd, "Write", { file_path: "a", content: "b" })));
  ask(cwd, "Is this finished?", 'The user answered: "Is this finished?"="No, keep going"');
  assert.equal(readMarker(cwd).state, "running");
  handle({ hook_event_name: "PostToolUse", tool_name: "Bash", cwd, tool_input: { command: 'node "x/run-loop.js"' }, tool_response: '{"status":"done"}' });
  ask(cwd, "Is this finished?", 'The user answered: "Is this finished?"="Yes, it is finished"');
  assert.equal(readMarker(cwd), null);
  assert.equal(pre(cwd, "Write", { file_path: "a", content: "b" }), "");
});

test("in autonomous mode a 'done' ends the run at once", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Autonomous loop");
  handle({ hook_event_name: "PostToolUse", tool_name: "Bash", cwd, tool_input: { command: 'node "x/run-loop.js"' }, tool_response: '{"status":"done"}' });
  assert.equal(readMarker(cwd), null);
});

test("an autonomous run that is not finished cannot stop: the model is told to carry on", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Autonomous loop");
  const out = JSON.parse(handle({ hook_event_name: "Stop", cwd }));
  assert.equal(out.decision, "block");
  assert.match(out.reason, /keep building/);
  assert.equal(readMarker(cwd).stopBlocks, 1);
});

test("the Stop message says what the last run check found", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Autonomous loop");
  require("./run-guard").updateMarker(cwd, { lastReason: "2 item(s) pending, no evidence yet for: 25 postings" });
  assert.match(JSON.parse(handle({ hook_event_name: "Stop", cwd })).reason, /no evidence yet for: 25 postings/);
});

test("an autonomous run stops only when it is done", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Autonomous loop");
  handle({ hook_event_name: "PostToolUse", tool_name: "Bash", cwd, tool_input: { command: 'node "x/run-loop.js"' }, tool_response: '{"status":"done"}' });
  assert.equal(handle({ hook_event_name: "Stop", cwd }), "");
});

test("step mode is not forced to continue (the user drives it)", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Step by step");
  assert.equal(handle({ hook_event_name: "Stop", cwd }), "");
});

test("a gated run waiting for the user's answer cannot stop either", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Ask before critical actions");
  handle({ hook_event_name: "PostToolUse", tool_name: "Bash", cwd, tool_input: { command: 'node "x/run-loop.js"' }, tool_response: '{"status":"done"}' });
  assert.match(JSON.parse(handle({ hook_event_name: "Stop", cwd })).reason, /Is this finished/);
});

test("the safety cap lets a stuck run stop after many forced continues", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Autonomous loop");
  require("./run-guard").updateMarker(cwd, { stopBlocks: require("./run-guard").MAX_STOP_BLOCKS });
  assert.equal(handle({ hook_event_name: "Stop", cwd }), "");
});

test("with no run there is nothing to continue", () => {
  assert.equal(handle({ hook_event_name: "Stop", cwd: project() }), "");
});

test("a done from the run check clears the run even when Claude Code wraps the Bash output in an object", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Autonomous loop");
  handle({
    hook_event_name: "PostToolUse",
    tool_name: "Bash",
    cwd,
    tool_input: { command: 'node "x/run-loop.js"' },
    tool_response: { stdout: '{"decision":"stop","status":"done","reason":"all done-list items pass","gated":[]}', stderr: "", interrupted: false },
  });
  assert.equal(readMarker(cwd), null);
});

test("the run check finds the open run in a parent folder when it is called from a subfolder", () => {
  const { findRunDir } = require("./run-guard");
  const top = project();
  fs.mkdirSync(path.dirname(markerPath(top)), { recursive: true });
  fs.writeFileSync(markerPath(top), JSON.stringify({ state: "running", mode: "autonomous" }));
  const deep = path.join(top, "a", "b");
  fs.mkdirSync(deep, { recursive: true });
  assert.equal(findRunDir(deep), top);
});

test("the plugin copies of the run scripts match the scripts folder", () => {
  const root = path.join(__dirname, "..", "plugin", "skills", "reprompter", "scripts");
  for (const f of ["run-guard.js", "run-loop.js", "run-mode.js", "reprompt-log.js"]) {
    assert.equal(fs.readFileSync(path.join(root, f), "utf8"), fs.readFileSync(path.join(__dirname, f), "utf8"), f);
  }
});

test("a run gets a run id when it starts, and guard events carry it", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Autonomous loop");
  const runId = readMarker(cwd).runId;
  assert.match(runId, /^[0-9a-f]{8}$/);
  const log = path.join(cwd, "log.jsonl");
  process.env.REPROMPT_LOG_PATH = log;
  try {
    handle({ hook_event_name: "Stop", cwd, session_id: "sess-1" });
  } finally {
    delete process.env.REPROMPT_LOG_PATH;
  }
  const lines = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  assert.ok(lines.length >= 1, "a stop event is logged");
  assert.equal(lines[lines.length - 1].runId, runId);
  assert.equal(lines[lines.length - 1].sessionId, "sess-1");
});

test("the cleared-run event still carries the run id of the run it closed", () => {
  const cwd = project();
  ask(cwd, "What next?", "Run it now");
  ask(cwd, "How should I run this?", "Autonomous loop");
  const runId = readMarker(cwd).runId;
  const log = path.join(cwd, "log.jsonl");
  process.env.REPROMPT_LOG_PATH = log;
  try {
    handle({ hook_event_name: "UserPromptSubmit", cwd, prompt: "cancel run" });
  } finally {
    delete process.env.REPROMPT_LOG_PATH;
  }
  const cleared = fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).find((e) => e.event === "marker-cleared");
  assert.equal(cleared.runId, runId);
});
