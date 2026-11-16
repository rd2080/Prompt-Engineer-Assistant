"use strict";

// /reprompt --goal <text>: the finished prompt also comes with a /goal command card.
// The command text is built by script (goal-command.js); the model copies it.
const path = require("node:path");
const { buildGoalCommand } = require("./goal-command");

const GOAL = /^--goal(?:\s+([\s\S]*))?$/;

function parseGoal(request) {
  const m = GOAL.exec(String(request || "").trim());
  return m ? { arg: (m[1] || "").trim() } : null;
}

function buildGoalContext(arg, threshold, runId) {
  const text = String(arg || "").trim();
  if (!text) {
    return {
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext:
          "The user typed /reprompt --goal with no goal text. Ask them in one sentence what the goal is (what should be done and how they will know it is done), then continue the /reprompt protocol in GOAL MODE.",
      },
    };
  }
  const packet = buildGoalCommand(text, { target: "codex" });
  const script = path.join(__dirname, "goal-command.js");
  const summary = `Goal mode: the final answer will also include a /goal command card. Risk level (by script): ${packet.risk.level}. Target score: ${threshold}+.`;
  const commandLine = packet.goal_command
    ? `Goal command (copy this exact line, do not rewrite it): ${packet.goal_command}`
    : `The goal command is BLOCKED by script because the request touches high-risk surfaces (${(packet.risk.forbiddenHits || []).join(", ")}). Do not write a /goal command. Say so in one sentence and still give the prompt.`;
  const context = [
    "RE-PROMPT PROTOCOL START",
    "GOAL MODE: the user wants the finished prompt as a /goal command card.",
    summary,
    "The normal /reprompt protocol still applies: score first by script, ask questions until the score is good, pick the technique, write the prompt in the plain sections.",
    "At the very end, after the final prompt block, add one more fenced block (```text) holding only the /goal command below. Never invent or reword the command yourself.",
    "Rules from the command builder: one line, starts with /goal, holds only a compressed summary (never the full prompt or XML after it), keeps the no prod/auth/browser/cookie/payment/social/secret boundary, and is a command the user runs themselves (nothing here can intercept /goal).",
    `If the user's answers change the goal a lot, re-run: node "${script}" --input "<updated goal>" --format text and copy its output line.`,
    commandLine,
    `Goal text: ${text}`,
    ...(runId ? [`Run id for the log: ${runId}`] : []),
  ].join("\n");
  return { systemMessage: summary, hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: context } };
}

module.exports = { parseGoal, buildGoalContext };
