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
//   UserPromptSubmit: a message does NOT end a running run (an answer to a question
//     mid-run lets the run carry on). Only a message starting "cancel run" or "stop run"
//     ends it. Any message gives the run a fresh stall budget.
//   Stall: if the run check's progress has not moved for STALL_LIMIT blocks, Stop is
//     allowed (logged as "stalled"); the run stays open for the next user message.
// The marker lives at <project>/.reprompt/active-run.json. Exit 0 always; a deny is
// printed as hook JSON. Unreadable input is ignored (no run), never blocks a tool.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { gatedHits } = require("./run-mode");
const { appendEvent } = require("./reprompt-log");

// Set from the hook input, so every event can say which session it came from.
let SESSION = "";

// Every guard decision goes into the run log, so a stuck run can be read back afterwards.
// Logging never blocks or changes a decision. Each event carries the run id of the open run.
function logGuard(cwd, event) {
  try {
    const marker = readMarker(cwd);
    appendEvent({ type: "guard", cwd: cwd || "", runId: marker ? marker.runId || null : null, sessionId: SESSION || null, ...event });
  } catch {
    /* logging is best effort */
  }
}

// The run check may be called from a subfolder: find the folder that holds the open run.
function findRunDir(start) {
  let dir = path.resolve(start || process.cwd());
  for (;;) {
    if (fs.existsSync(markerPath(dir))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return path.resolve(start || process.cwd());
    dir = parent;
  }
}

function newRunId() {
  return crypto.randomUUID().slice(0, 8);
}

const head = (s, n) => String(s || "").slice(0, n);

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
// Blocks with no new progress before Stop is allowed. Kept below the harness limit of 9,
// so the harness never overrides the guard.
const STALL_LIMIT = 5;
// A message that starts with "cancel run" or "stop run" ends the run.
const CANCEL_RUN = /^\s*(cancel|stop)\s+(the\s+)?run\b/i;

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
  const before = readMarker(cwd);
  const file = markerPath(cwd);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${JSON.stringify({ ...marker, updatedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
  if (!before || before.state !== marker.state) {
    logGuard(cwd, { event: "marker-state", from: before ? before.state : null, to: marker.state, mode: marker.mode || null });
  }
}

// Adds fields to the marker, if a run is active. Used by the run check to report progress.
function updateMarker(cwd, patch) {
  const m = readMarker(cwd);
  if (!m) return;
  writeMarker(cwd, { ...m, ...patch });
}

function clearMarker(cwd, reason) {
  const before = readMarker(cwd);
  // Log first: the event carries the run id, which is read from the marker.
  if (before) logGuard(cwd, { event: "marker-cleared", from: before.state, mode: before.mode || null, reason });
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
    writeMarker(input.cwd, { state: "awaiting-mode", mode: null, runId: newRunId() });
    return;
  }
  if (q.includes(FINISHED_QUESTION)) {
    const marker = readMarker(input.cwd);
    if (!marker || marker.state !== "awaiting-confirm") return;
    if (answer.includes(FINISHED_YES)) clearMarker(input.cwd, "user confirmed finished");
    else writeMarker(input.cwd, { state: "running", mode: marker.mode });
    return;
  }
  if (q.includes(RUN_MODE_QUESTION)) {
    const chosen = MODE_LABELS.find((m) => answer.includes(m.label));
    const marker = readMarker(input.cwd);
    if (chosen && marker && marker.state === "awaiting-mode") {
      writeMarker(input.cwd, { state: "running", mode: chosen.id, runId: marker.runId || newRunId() });
    }
  }
}

// PostToolUse on Bash: a run-loop answer of "done" ends the run.
// The text a Bash call printed. Claude Code wraps it as {stdout, stderr, ...}, so read stdout.
function bashOutput(toolResponse) {
  if (toolResponse && typeof toolResponse === "object" && typeof toolResponse.stdout === "string") return toolResponse.stdout;
  return answerText(toolResponse);
}

function onBashDone(input) {
  const cmd = input.tool_input && typeof input.tool_input.command === "string" ? input.tool_input.command : "";
  if (!/run-loop\.js/.test(cmd)) return;
  const response = input.tool_response;
  const text = bashOutput(response);
  const doneMatched = /"status"\s*:\s*"done"/.test(text);
  // The raw shape of the Bash response, so a missed "done" can be seen in the log.
  const marker = readMarker(input.cwd);
  logGuard(input.cwd, {
    event: "bash-run-check",
    command: head(cmd, 200),
    responseType: Array.isArray(response) ? "array" : typeof response,
    responseKeys: response && typeof response === "object" && !Array.isArray(response) ? Object.keys(response) : null,
    responseHead: head(text, 600),
    doneMatched,
    markerBefore: marker ? marker.state : null,
  });
  if (!doneMatched) return;
  if (marker && marker.mode === "gated") {
    writeMarker(input.cwd, { state: "awaiting-confirm", mode: "gated" });
  } else {
    clearMarker(input.cwd, "run check said done");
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

// The run's progress, as the run check reports it. A block counts as "no progress"
// while this key stays the same.
function progressKey(marker) {
  return `${marker.doneCount || 0}|${marker.lastStatus || ""}`;
}

// True when STALL_LIMIT blocks have passed with no new progress.
function isStalled(marker) {
  return marker.progressKey === progressKey(marker) && (Number(marker.stallBlocks) || 0) >= STALL_LIMIT;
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
  if (isStalled(marker)) return null;
  const key = progressKey(marker);
  const stall = marker.progressKey === key ? (Number(marker.stallBlocks) || 0) : 0;
  updateMarker(input.cwd, { stopBlocks: blocks + 1, stallBlocks: stall + 1, progressKey: key });
  const reason = awaitingConfirm
    ? 'The loop says the work is done. Ask the user with AskUserQuestion: "Is this finished?" (choices "Yes, it is finished" and "No, keep going").'
    : `The run is not finished, so keep building. Do the next step of the done-list, then call the run check (run-loop.js). Last check said: ${marker.lastReason || "not checked yet"}.`;
  return { decision: "block", reason };
}

// Why a Stop was allowed through, for the log.
function stopAllowReason(marker) {
  if (!marker) return "no run marker";
  if (marker.state !== "running" && marker.state !== "awaiting-confirm") return `marker state ${marker.state}`;
  if (marker.mode !== "autonomous" && marker.state === "running") return `mode ${marker.mode}`;
  if (isStalled(marker)) return `stalled: ${STALL_LIMIT} blocks with no new progress; last check: ${marker.lastReason || "none"}`;
  return "safety cap reached";
}

function handle(input) {
  SESSION = input.session_id || SESSION;
  switch (input.hook_event_name) {
    case "Stop": {
      const before = readMarker(input.cwd);
      const d = stopDecision(input);
      logGuard(input.cwd, {
        event: "stop",
        decision: d ? "block" : "allow",
        stopHookActive: !!input.stop_hook_active,
        markerState: before ? before.state : null,
        markerMode: before ? before.mode || null : null,
        lastStatus: before ? before.lastStatus || null : null,
        doneCount: before ? before.doneCount || 0 : null,
        stopBlocks: before ? Number(before.stopBlocks) || 0 : null,
        stallBlocks: before ? Number(before.stallBlocks) || 0 : null,
        progressKey: before ? progressKey(before) : null,
        allowReason: d ? null : stopAllowReason(before),
      });
      return d ? JSON.stringify(d) : "";
    }
    case "PreToolUse": {
      const d = preToolDecision(input);
      if (d) {
        const ti = input.tool_input || {};
        logGuard(input.cwd, {
          event: "deny",
          tool: input.tool_name || "",
          target: head(ti.command || ti.file_path || "", 200),
          reason: head(d.hookSpecificOutput.permissionDecisionReason, 200),
        });
      }
      return d ? JSON.stringify(d) : "";
    }
    case "PostToolUse":
      if (input.tool_name === "AskUserQuestion") onAskAnswered(input);
      if (input.tool_name === "Bash") onBashDone(input);
      return "";
    case "UserPromptSubmit": {
      const prompt = typeof input.prompt === "string" ? input.prompt : "";
      const marker = readMarker(input.cwd);
      if (marker && CANCEL_RUN.test(prompt)) {
        clearMarker(input.cwd, "user cancelled the run");
        return "";
      }
      if (marker) {
        // A message does not end the run; it gives the run a fresh stall budget.
        updateMarker(input.cwd, { stallBlocks: 0 });
        logGuard(input.cwd, { event: "user-message", markerState: marker.state, promptHead: head(prompt, 200) });
      }
      return "";
    }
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

module.exports = { handle, preToolDecision, stopDecision, readMarker, updateMarker, markerPath, findRunDir, PLUGIN_BASH, MAX_STOP_BLOCKS, STALL_LIMIT };
