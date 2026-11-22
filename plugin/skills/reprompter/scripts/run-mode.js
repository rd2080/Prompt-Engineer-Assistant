"use strict";

// Run modes offered after /reprompt delivers a finished prompt.
//   autonomous - keep building until the prompt's done-list passes
//   gated      - run without asking, but stop and ask before a gated action
//   step       - the current behaviour: one step at a time, the user drives
const RUN_MODES = [
  { id: "autonomous", label: "Autonomous loop" },
  { id: "gated", label: "Ask before critical actions" },
  { id: "step", label: "Step by step" },
];

// Actions that always stop and ask in gated mode. The user may add more.
const GATED_ACTIONS = [
  { id: "prod", label: "Production deploys or prod data", pattern: /\b(prod(uction)?|live (site|db|database)|deploy(ing)? to prod)\b/i },
  { id: "main", label: "Push or merge to main", pattern: /\b(push|merge|commit)\w*\b[^\n]*\b(to|into|on)\s+(the\s+)?(main|master)\b|\bgit\s+push\b[^\n]*\b(main|master)\b/i },
  { id: "delete", label: "Delete files or data", pattern: /\b(rm\s+-\w*[rR]\w*|delete|drop\s+(table|database)|truncate|purge|wipe)\b/i },
  { id: "spend", label: "Install packages or call paid APIs", pattern: /\b(npm|pnpm|yarn|pip|brew|gem|cargo)\s+(install|add|i)\b|\b(paid api|billing|stripe|openai api key)\b|\bcharge (my|the|a|their) (card|customer)\b/i },
];

// Returns the gated-action ids an action description touches (empty when none).
function gatedHits(action) {
  const text = String(action || "");
  return GATED_ACTIONS.filter((g) => g.pattern.test(text)).map((g) => g.id);
}

// What the loop does with one action in a given mode.
// Returns "run" or "ask". Only "gated" stops for a gated action.
function decideAction(mode, action) {
  if (mode === "gated" && gatedHits(action).length) return "ask";
  return "run";
}

// The loop stops when every done-list item passes, or when a gated action
// comes up in gated mode. Pure check, used by the skill text and tests.
function loopStep(mode, doneList, results, action) {
  if (decideAction(mode, action) === "ask") return { status: "ask", reason: gatedHits(action).join(", ") };
  // An empty done-list would pass at once and stop the loop before any work: refuse it.
  if (mode === "autonomous" && (!Array.isArray(doneList) || doneList.length === 0)) {
    return { status: "blocked", reason: "autonomous mode needs a non-empty done-list" };
  }
  const pending = doneList.filter((item) => results[item] !== true);
  // Every mode stops once the list passes, so gated and step runs never loop forever.
  if (doneList.length > 0 && pending.length === 0) return { status: "done", reason: "all done-list items pass" };
  return { status: "continue", reason: pending.length ? `${pending.length} item(s) pending` : "" };
}

function runModeContextLine() {
  const path = require("node:path");
  const modes = RUN_MODES.map((m, i) => `(${String.fromCharCode(97 + i)}) ${m.label}`).join(", ");
  // The absolute path is given here so the model never has to search for the command.
  const runCheck = path.join(__dirname, "run-loop.js");
  return `Run mode (only after the user picks Run it now: ask once with AskUserQuestion, before any build starts): ${modes}. Gated actions in mode (b): ${GATED_ACTIONS.map((g) => g.label).join("; ")}. Run check (call before each action in a chosen run): node "${runCheck}" with JSON on stdin: mode, doneList (the items under "How to check it works"), results, action, statePath (.reprompt/runs/<run id>/progress.json) and runId (the run id from the hook context, so the chosen mode is logged).`;
}

module.exports = { RUN_MODES, GATED_ACTIONS, gatedHits, decideAction, loopStep, runModeContextLine };
