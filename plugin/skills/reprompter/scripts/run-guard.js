#!/usr/bin/env node
"use strict";

// Enforces the run-mode choice in code, as Claude Code hooks (registered by the plugin):
//   PostToolUse on AskUserQuestion: "What next?" answered "Run it now" starts a run
//     (marker state awaiting-mode); "How should I run this?" records the chosen mode.
//   PreToolUse on every tool: while a run is awaiting its mode, build tools are denied.
//     In gated mode, a gated action (push to main, delete, prod, paid install) is denied
//     and the model must ask the user first.
//   PostToolUse on Bash of run-loop.js: a "done" answer clears the marker in autonomous
//     and step modes. In gated mode it waits: only the user's "Yes, it is finished" clears it.
//   Every mode: while a run is active, nothing may write to .reprompt/ except run-loop.js.
//   Stop: an autonomous run that is not finished (or a gated run waiting for the user's
//     "Is this finished?" answer) is not allowed to end: the model is told to carry on.
//     Ends only when the run is done, the user interrupts, or the safety cap is reached.
//   UserPromptSubmit: a new user message clears any marker.
// The marker lives at <project>/.reprompt/active-run.json. Exit 0 always; a deny is
// printed as hook JSON. Unreadable input is ignored (no run), never blocks a tool.

const fs = require("node:fs");
const path = require("node:path");
const { gatedHits } = require("./run-mode");

const MODE_LABELS = [
  { id: "autonomous", label: "Autonomous loop" },
  { id: "gated", label: "Ask before critical actions" },
  { id: "step", label: "Step by step" },
];
const RUN_MODE_QUESTION = "How should I run this";
const HANDOFF_QUESTION = "What next";
const RUN_IT_NOW = "Run it now";
const FINISHED_QUESTION = "Is this finished";
const FINISHED_YES = "Yes, it is finished";

// Tools that never change anything, plus the AskUserQuestion form itself.
const ALWAYS_ALLOWED = new Set(["AskUserQuestion", "Read", "Glob", "Grep", "TodoWrite", "ToolSearch"]);
// Bash commands that only call this plugin's own scripts (no chaining).
const PLUGIN_BASH = /^\s*node\s+"?[^"\s;&|`$()]*(reprompt-[a-z-]+|run-loop|run-mode)\.js"?(\s[^;&|`$()]*)?\s*$/;

// Safety valve: after this many forced continues the run may stop, so a stuck run
// cannot spend tokens forever. The user can always interrupt sooner.
const MAX_STOP_BLOCKS = 100;

function markerPath(cwd) {
  return path.join(cwd || process.cwd(), ".reprompt", "active-run.json");
}

function readMarker(cwd) {
  try {
    const m = JSON.parse(fs.readFileSync(markerPath(cwd), "utf8"));
    return m && typeof m === "object" ? m : null;
  } catch {
    return null;
  }
}

function writeMarker(cwd, marker) {
  const file = markerPath(cwd);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${JSON.stringify({ ...marker, updatedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
}

// Adds fields to the marker, if a run is active. Used by the run check to report progress.
function updateMarker(cwd, patch) {
  const m = readMarker(cwd);
  if (!m) return;
  writeMarker(cwd, { ...m, ...patch });
}

function clearMarker(cwd) {
  try {
    fs.rmSync(markerPath(cwd), { force: true });
  } catch {
    /* nothing to clear */
  }
}

// The text of the question asked by an AskUserQuestion call.
function questionText(toolInput) {
  const qs = toolInput && Array.isArray(toolInput.questions) ? toolInput.questions : [];
  return qs.map((q) => (q && typeof q.question === "string" ? q.question : "")).join(" ");
}

// The answer text, however the host shaped the response.
function answerText(toolResponse) {
  try {
    return typeof toolResponse === "string" ? toolResponse : JSON.stringify(toolResponse || "");
  } catch {
    return "";
  }
}

// PostToolUse on AskUserQuestion: starts a run or records its mode.
function onAskAnswered(input) {
  const q = questionText(input.tool_input);
  const answer = answerText(input.tool_response);
  if (q.includes(HANDOFF_QUESTION) && answer.includes(RUN_IT_NOW)) {
    writeMarker(input.cwd, { state: "awaiting-mode", mode: null });
    return;
  }
  if (q.includes(FINISHED_QUESTION)) {
    const marker = readMarker(input.cwd);
    if (!marker || marker.state !== "awaiting-confirm") return;
    if (answer.includes(FINISHED_YES)) clearMarker(input.cwd);
    else writeMarker(input.cwd, { state: "running", mode: marker.mode });
    return;
  }
  if (q.includes(RUN_MODE_QUESTION)) {
    const chosen = MODE_LABELS.find((m) => answer.includes(m.label));
    const marker = readMarker(input.cwd);
    if (chosen && marker && marker.state === "awaiting-mode") {
      writeMarker(input.cwd, { state: "running", mode: chosen.id });
    }
  }
}

// PostToolUse on Bash: a run-loop answer of "done" ends the run.
function onBashDone(input) {
  const cmd = input.tool_input && typeof input.tool_input.command === "string" ? input.tool_input.command : "";
  if (!/run-loop\.js/.test(cmd)) return;
  if (!/"status"\s*:\s*"done"/.test(answerText(input.tool_response))) return;
  const marker = readMarker(input.cwd);
  if (marker && marker.mode === "gated") {
    writeMarker(input.cwd, { state: "awaiting-confirm", mode: "gated" });
  } else {
    clearMarker(input.cwd);
  }
}

// The text a tool call would act on, for the gated-action check.
function actionText(toolName, toolInput) {
  const ti = toolInput || {};
  if (toolName === "Bash") return String(ti.command || "");
  if (toolName === "Write") return `${ti.file_path || ""} ${ti.content || ""}`;
  if (toolName === "Edit" || toolName === "MultiEdit") return `${ti.file_path || ""} ${ti.new_string || ""}`;
  return "";
}

function deny(reason) {
  return {
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
  };
}

// PreToolUse: null when the tool may run, otherwise a deny object.
function preToolDecision(input) {
  const marker = readMarker(input.cwd);
  if (!marker || !["awaiting-mode", "running", "awaiting-confirm"].includes(marker.state)) return null;
  const tool = input.tool_name || "";
  const ti = input.tool_input || {};
  if (ALWAYS_ALLOWED.has(tool)) return null;
  const isPluginBash = tool === "Bash" && PLUGIN_BASH.test(String(ti.command || ""));
  if (isPluginBash) return null;

  // The run's own record is off limits to the model: only run-loop.js may change it.
  // A run-loop call may name the record as its state file; any other command that
  // touches the record, or chains a write onto a run-loop call, is refused.
  const cmd = String(ti.command || "");
  const runLoopCall = /run-loop\.js/.test(cmd) && !/(\brm\b|\bmv\b|\bcp\b|\btee\b|\bsed\b|\bdd\b|\btruncate\b|\bunlink\b|>)/.test(cmd);
  const writesRecord =
    (tool === "Bash" && cmd.includes(".reprompt") && !runLoopCall) ||
    (["Write", "Edit", "MultiEdit", "NotebookEdit"].includes(tool) && String(ti.file_path || "").includes(".reprompt"));
  if (writesRecord) return deny("The run record in .reprompt/ is managed by the run check only. Do not change it.");

  if (marker.state === "awaiting-confirm") {
    return deny('The loop says the work is done. Ask the user with AskUserQuestion: "Is this finished?" (choices "Yes, it is finished" and "No, keep going"). Nothing else runs until they answer.');
  }
  if (marker.state === "awaiting-mode") {
    return deny(
      'Run mode not chosen yet. Before any build step, ask the user "How should I run this?" with AskUserQuestion (Autonomous loop, Ask before critical actions, Step by step). Only the form and reads are allowed until the user picks.'
    );
  }
  if (marker.mode === "gated") {
    const hits = gatedHits(actionText(tool, input.tool_input));
    if (hits.length) {
      return deny(`This is a gated action (${hits.join(", ")}) in "Ask before critical actions" mode. Ask the user with AskUserQuestion before doing it.`);
    }
  }
  return null;
}

// Stop: returns a block decision while the run must carry on, otherwise nothing.
function stopDecision(input) {
  const marker = readMarker(input.cwd);
  if (!marker) return null;
  const autonomousOpen = marker.state === "running" && marker.mode === "autonomous";
  const awaitingConfirm = marker.state === "awaiting-confirm";
  if (!autonomousOpen && !awaitingConfirm) return null;
  const blocks = Number(marker.stopBlocks) || 0;
  if (blocks >= MAX_STOP_BLOCKS) return null;
  updateMarker(input.cwd, { stopBlocks: blocks + 1 });
  const reason = awaitingConfirm
    ? 'The loop says the work is done. Ask the user with AskUserQuestion: "Is this finished?" (choices "Yes, it is finished" and "No, keep going").'
    : `The run is not finished, so keep building. Do the next step of the done-list, then call the run check (run-loop.js). Last check said: ${marker.lastReason || "not checked yet"}.`;
  return { decision: "block", reason };
}

function handle(input) {
  switch (input.hook_event_name) {
    case "Stop": {
      const d = stopDecision(input);
      return d ? JSON.stringify(d) : "";
    }
    case "PreToolUse": {
      const d = preToolDecision(input);
      return d ? JSON.stringify(d) : "";
    }
    case "PostToolUse":
      if (input.tool_name === "AskUserQuestion") onAskAnswered(input);
      if (input.tool_name === "Bash") onBashDone(input);
      return "";
    case "UserPromptSubmit":
      clearMarker(input.cwd);
      return "";
    default:
      return "";
  }
}

function main() {
  let input;
  try {
    input = JSON.parse(fs.readFileSync(0, "utf8"));
  } catch {
    return;
  }
  if (!input || typeof input !== "object") return;
  const out = handle(input);
  if (out) process.stdout.write(`${out}\n`);
}

if (require.main === module) main();

module.exports = { handle, preToolDecision, stopDecision, readMarker, updateMarker, markerPath, PLUGIN_BASH, MAX_STOP_BLOCKS };
