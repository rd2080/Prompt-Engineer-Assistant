#!/usr/bin/env node
"use strict";

// The runtime check for a chosen run mode. The model calls this before each
// action it is about to take, and follows the answer:
//   stdin: {"mode": "autonomous|gated|step", "doneList": ["..."], "results": {"...": true}, "action": "..."}
//   stdout: {"decision": "run|ask|hold|stop", "status": "continue|done|ask|blocked", "reason": "...", "gated": [...]}
// Exit 0 for any valid request, 2 for a request it cannot read.

const { RUN_MODES, decideAction, gatedHits, loopStep } = require("./run-mode");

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
  const action = req.action === undefined ? "" : String(req.action);
  return { mode: req.mode, doneList, results, action };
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
    raw = require("node:fs").readFileSync(0, "utf8");
  } catch {
    raw = "";
  }
  const req = parseRequest(raw);
  if (req.error) {
    process.stderr.write(`run-loop: ${req.error}\n`);
    process.exit(2);
  }
  process.stdout.write(`${JSON.stringify(decide(req))}\n`);
}

if (require.main === module) main();

module.exports = { parseRequest, decide };
