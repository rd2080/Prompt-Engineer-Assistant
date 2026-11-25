#!/usr/bin/env node
"use strict";

// The runtime check for a chosen run mode. The model calls this before each
// action it is about to take, and follows the answer:
//   stdin: {"mode": "autonomous|gated|step", "doneList": ["..."], "results": {"...": true},
//           "evidence": {"...": "counts and source links that prove the item"},
//           "action": "...", "statePath": "optional file"}
//   stdout: {"decision": "run|ask|hold|stop", "status": "continue|done|ask|blocked", "reason": "...", "gated": [...]}
// A done-item counts as passed only with a non-empty evidence string; a bare
// true stays pending. An item with a "checks" command is decided by the command:
// exit 0 passes it, anything else fails it, and the model's own answer is ignored. With statePath, results and evidence from earlier calls
// are merged in and saved back, so a long run keeps its progress across context resets.
// Exit 0 for any valid request, 2 for a request it cannot read.

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { RUN_MODES, decideAction, gatedHits, loopStep, CHECK_PASSED_PREFIX } = require("./run-mode");
const { appendEvent } = require("./reprompt-log");
const { updateMarker, readMarker, findRunDir } = require("./run-guard");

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
  const checks = req.checks === undefined ? {} : req.checks;
  if (!checks || typeof checks !== "object" || Array.isArray(checks)) {
    return { error: "checks must be an object of done-item to a shell command" };
  }
  if (Object.values(checks).some((x) => typeof x !== "string" || !x.trim())) {
    return { error: "each check must be a non-empty shell command" };
  }
  const evidence = req.evidence === undefined ? {} : req.evidence;
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) {
    return { error: "evidence must be an object of done-item to a short text note" };
  }
  if (Object.values(evidence).some((x) => typeof x !== "string")) {
    return { error: "each evidence value must be a string" };
  }
  const action = req.action === undefined ? "" : String(req.action);
  return { mode: req.mode, doneList, results, evidence, checks, action, statePath: req.statePath, runId: req.runId };
}

// Runs each done-item's check command in the project folder. Exit 0 passes the item;
// the output is not trusted as evidence, only the exit code and the command text are kept.
// A command that tests nothing (true, :, exit 0, a bare echo) never proves a done-item.
const TRIVIAL_CHECK = /^\s*(true|:|exit\s+0|echo\b[^|&;<>]*)\s*$/;

function runChecks(checks) {
  const results = {};
  const evidence = {};
  const exits = {};
  for (const [item, cmd] of Object.entries(checks)) {
    if (TRIVIAL_CHECK.test(cmd)) {
      results[item] = false;
      evidence[item] = `check refused: the command tests nothing: ${cmd}`;
      exits[item] = "refused";
      continue;
    }
    const r = spawnSync("/bin/sh", ["-c", cmd], { cwd: process.cwd(), timeout: 120000, encoding: "utf8", stdio: "ignore" });
    const passed = r.status === 0;
    results[item] = passed;
    exits[item] = r.status === null ? "timeout" : r.status;
    evidence[item] = passed ? `${CHECK_PASSED_PREFIX}${cmd}` : `check failed (exit ${exits[item]}): ${cmd}`;
  }
  return { results, evidence, exits };
}

// Results and evidence saved by earlier calls. A missing or unreadable file means none.
function loadState(file) {
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    const obj = (x) => (x && typeof x === "object" && !Array.isArray(x) ? x : {});
    return { results: obj(saved.results), evidence: obj(saved.evidence) };
  } catch {
    return { results: {}, evidence: {} };
  }
}

// Atomic write, owner-only. The folder is created if needed.
function saveState(file, results, evidence = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify({ results, evidence, updatedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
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
  const step = loopStep(req.mode, req.doneList, req.results, req.action, req.evidence || {});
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
  // Saved progress keeps only what the run check proved (its own check result), so an
  // item claimed by Claude alone must be proved again in each call.
  let checkExits = {};
  if (req.statePath) {
    const saved = loadState(req.statePath);
    const proven = (k) => typeof saved.evidence[k] === "string" && saved.evidence[k].startsWith(CHECK_PASSED_PREFIX);
    const keep = Object.keys(saved.results).filter(proven);
    req.results = { ...Object.fromEntries(keep.map((k) => [k, saved.results[k]])), ...req.results };
    req.evidence = { ...Object.fromEntries(keep.map((k) => [k, saved.evidence[k]])), ...req.evidence };
  }
  if (Object.keys(req.checks).length) {
    const checked = runChecks(req.checks);
    req.results = { ...req.results, ...checked.results };
    req.evidence = { ...req.evidence, ...checked.evidence };
    checkExits = checked.exits;
  }
  const out = decide(req);
  // The run is the open one in this folder or a parent (the run check may run from a subfolder).
  const runDir = findRunDir(process.cwd());
  const doneCount = Object.values(req.results).filter((v) => v === true).length;
  // Let an active run know where it stands, so the Stop hook can say what is left.
  try {
    const before = readMarker(runDir);
    if (before) {
      updateMarker(runDir, { lastReason: out.reason, lastStatus: out.status, doneCount });
    }
  } catch {
    /* no run marker, or it cannot be written: the run check still answers */
  }
  // Every check is logged, with or without a run id, so a run can be read back later.
  const marker = readMarker(runDir);
  try {
    appendEvent({
      type: "guard",
      event: "run-check",
      cwd: runDir,
      runId: (marker && marker.runId) || req.runId || null,
      mode: req.mode,
      status: out.status,
      decision: out.decision,
      doneCount,
      doneListSize: req.doneList.length,
      checkExits,
      reason: String(out.reason).slice(0, 300),
      statePath: req.statePath || null,
    });
  } catch {
    /* logging never blocks a run */
  }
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
      saveState(req.statePath, req.results, req.evidence);
    } catch (err) {
      process.stderr.write(`run-loop: could not save progress to ${req.statePath}: ${err.message}\n`);
      process.exit(2);
    }
  }
  process.stdout.write(`${JSON.stringify(out)}\n`);
}

if (require.main === module) main();

module.exports = { parseRequest, decide, loadState, saveState };
