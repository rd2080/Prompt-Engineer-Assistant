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
// A done-item passes only when it is marked true AND has written evidence
// (for example the counts and source links it was checked against). A bare
// "true" is not enough: without evidence the item stays pending.
// Evidence must be a fresh, concrete check: it may not lean on an earlier run or an
// assumption, and it must name something checkable (a count, a link, a file or a command).
const STALE_EVIDENCE = /\b(earlier|previous(ly)?|before|assum\w*|should|likely|probably|expected|same code path)\b/i;
const CONCRETE_EVIDENCE = /\d|https?:\/\/|[\w.-]+\/[\w.-]+|\b(pytest|npm|node|git|curl|docker|make)\b/i;
// Written only by the run check itself when a done-item's check command exits 0.
// Claude's own evidence text cannot earn this prefix (the run check overwrites it).
const CHECK_PASSED_PREFIX = "check passed (run check): ";
function hasEvidence(evidence, item) {
  if (!evidence || typeof evidence[item] !== "string") return false;
  const text = evidence[item].trim();
  if (text.startsWith(CHECK_PASSED_PREFIX)) return true;
  return text.length > 0 && !STALE_EVIDENCE.test(text) && CONCRETE_EVIDENCE.test(text);
}

function loopStep(mode, doneList, results, action, evidence = {}) {
  if (decideAction(mode, action) === "ask") return { status: "ask", reason: gatedHits(action).join(", ") };
  // An empty done-list would pass at once and stop the loop before any work: refuse it.
  if (mode === "autonomous" && (!Array.isArray(doneList) || doneList.length === 0)) {
    return { status: "blocked", reason: "autonomous mode needs a non-empty done-list" };
  }
  const passed = (item) => results[item] === true && hasEvidence(evidence, item);
  const pending = doneList.filter((item) => !passed(item));
  const unproven = doneList.filter((item) => results[item] === true && !hasEvidence(evidence, item));
  // Every mode stops once the list passes, so gated and step runs never loop forever.
  if (doneList.length > 0 && pending.length === 0) return { status: "done", reason: "all done-list items pass" };
  const why = unproven.length
    ? `no evidence yet for: ${unproven.join("; ")} (evidence must be a fresh check that names a count, a link, a file or a command)`
    : "";
  return { status: "continue", reason: pending.length ? `${pending.length} item(s) pending${why ? `, ${why}` : ""}` : "" };
}

function runModeContextLine() {
  const path = require("node:path");
  const modes = RUN_MODES.map((m, i) => `(${String.fromCharCode(97 + i)}) ${m.label}`).join(", ");
  // The absolute path is given here so the model never has to search for the command.
  const runCheck = path.join(__dirname, "run-loop.js");
  return `Run mode (required: after the user picks Run it now, ask this with AskUserQuestion before any tool call, file write or build; no other tool may run first): ${modes}. Gated actions in mode (b): ${GATED_ACTIONS.map((g) => g.label).join("; ")}. Run check (required: call it before the first action and before every action in a chosen run): node "${runCheck}" with JSON on stdin: mode, doneList (the items under "How to check it works"), results (item to true or false), evidence (item to the counts and source links that prove it; a true with no evidence does not count), checks (item to a shell command that proves it; exit 0 passes, and it overrides your own answer), action, statePath (.reprompt/runs/<run id>/progress.json) and runId (the run id from the hook context, so the chosen mode is logged).`;
}

module.exports = { RUN_MODES, GATED_ACTIONS, gatedHits, decideAction, loopStep, hasEvidence, runModeContextLine, CHECK_PASSED_PREFIX };
