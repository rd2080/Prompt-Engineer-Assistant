#!/usr/bin/env node
"use strict";

// The runtime check for a chosen run mode. The model calls this before each
// action it is about to take, and follows the answer:
//   stdin: {"mode": "autonomous|gated|step", "doneList": ["..."], "results": {"...": true},
//           "action": "...", "statePath": "optional file"}
//   stdout: {"decision": "run|ask|hold|stop", "status": "continue|done|ask|blocked", "reason": "...", "gated": [...]}
// With statePath, results from earlier calls are merged in and the merged results
// are saved back, so a long run keeps its progress across context resets.
// Exit 0 for any valid request, 2 for a request it cannot read.

const fs = require("node:fs");
const path = require("node:path");
const { RUN_MODES, decideAction, gatedHits, loopStep } = require("./run-mode");
const { appendEvent } = require("./reprompt-log");

function parseRequest(raw) {
  let req;
  try {
    req = JSON.parse(raw);
  } catch {
    return { error: "input is not valid JSON" };
  }
  if (!req || typeof req !== "object") return { error: "input must be a JSON object" };
  const modes = RUN_MODES.map((m) => m.id);
  if (!modes.includes(req.mode)) return { error: `mode must be one of ${modes.join(", ")}` };
  const doneList = req.doneList === undefined ? [] : req.doneList;
  if (!Array.isArray(doneList) || doneList.some((x) => typeof x !== "string")) {
    return { error: "doneList must be a list of strings" };
  }
  const results = req.results === undefined ? {} : req.results;
  if (!results || typeof results !== "object" || Array.isArray(results)) {
    return { error: "results must be an object of done-item to true or false" };
  }
  if (req.runId !== undefined && (typeof req.runId !== "string" || !req.runId.trim())) {
    return { error: "runId must be a non-empty string" };
  }
  if (req.statePath !== undefined && (typeof req.statePath !== "string" || !req.statePath.trim())) {
    return { error: "statePath must be a non-empty file path" };
  }
  const action = req.action === undefined ? "" : String(req.action);
  return { mode: req.mode, doneList, results, action, statePath: req.statePath, runId: req.runId };
}

// Results saved by earlier calls. A missing or unreadable file means no earlier results.
function loadState(file) {
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    return saved && saved.results && typeof saved.results === "object" && !Array.isArray(saved.results) ? saved.results : {};
  } catch {
    return {};
  }
}

// Atomic write, owner-only. The folder is created if needed.
function saveState(file, results) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify({ results, updatedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// decision: "run" (go ahead), "ask" (stop and ask the user), "hold" (fix the
// request first) or "stop" (every done-list item passes; report and finish).
function decideFromStatus(mode, action, status) {
  if (status === "blocked") return "hold";
  if (status === "done") return "stop";
  return decideAction(mode, action);
}

function decide(req) {
  const step = loopStep(req.mode, req.doneList, req.results, req.action);
  return {
    decision: decideFromStatus(req.mode, req.action, step.status),
    status: step.status,
    reason: step.reason || "",
    gated: gatedHits(req.action),
  };
}

function main() {
  let raw = "";
  try {
    raw = fs.readFileSync(0, "utf8");
  } catch {
    raw = "";
  }
  const req = parseRequest(raw);
  if (req.error) {
    process.stderr.write(`run-loop: ${req.error}\n`);
    process.exit(2);
  }
  if (req.statePath) {
    req.results = { ...loadState(req.statePath), ...req.results };
  }
  const out = decide(req);
  // Record the chosen mode in the run log, so it does not depend on the model remembering to.
  if (req.runId) {
    try {
      appendEvent({ type: "run-mode", runId: req.runId, mode: req.mode });
    } catch {
      /* logging never blocks a run */
    }
  }
  if (req.statePath) {
    try {
      saveState(req.statePath, req.results);
    } catch (err) {
      process.stderr.write(`run-loop: could not save progress to ${req.statePath}: ${err.message}\n`);
      process.exit(2);
    }
  }
  process.stdout.write(`${JSON.stringify(out)}\n`);
}

if (require.main === module) main();

module.exports = { parseRequest, decide, loadState, saveState };
