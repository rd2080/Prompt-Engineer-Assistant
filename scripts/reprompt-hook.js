#!/usr/bin/env node
"use strict";

/**
 * UserPromptSubmit hook for the explicit /reprompt command.
 *
 * Runs only when the prompt starts with "/reprompt". Every other prompt exits
 * silently, so ordinary turns are untouched. For /reprompt it scores the text
 * after the command with the code-based scorer and returns:
 *   - systemMessage: shown to the user by the harness itself, so the starting
 *     score is visible before the model says or does anything;
 *   - additionalContext: the same facts for the model, with the rules to follow.
 * Fail-soft: any error means no output and exit 0, so a prompt is never blocked.
 */

const { evaluate, thresholdFromEnv } = require("./reprompt-score");

// The command as typed (/reprompt) or as the slash menu lists it (/reprompter:reprompter).
const COMMAND = /^\s*\/(?:reprompter:(?:reprompter|reprompt)|reprompt)(?:\s+([\s\S]*))?$/;

function readStdinSafe() {
  try {
    return require("node:fs").readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function buildOutput(prompt, env = process.env) {
  const match = COMMAND.exec(String(prompt || ""));
  if (!match) return null;

  const request = (match[1] || "").trim();
  const threshold = thresholdFromEnv(env);
  if (!request) {
    return {
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext:
          "The user typed /reprompt with no prompt text. Ask them which prompt they want improved, then continue the /reprompt protocol.",
      },
    };
  }

  const evaluation = evaluate(request, threshold);
  const dims = Object.entries(evaluation.dimensions)
    .map(([name, value]) => `${name} ${value}`)
    .join(", ");
  const summary = `Prompt score (computed by script, not by the model): ${evaluation.overall}/10. ${dims}. Weakest: ${evaluation.weakest.join(", ")}. Target: ${threshold}+.`;

  const context = [
    "RE-PROMPT PROTOCOL START",
    summary,
    evaluation.good
      ? "The prompt already meets the target. Say so, then go to the technique step."
      : "The prompt is below the target. Ask questions in rounds until the script score reaches the target. Every round must include the option to skip the rest and proceed with assumptions.",
    "Your first words to the user must restate this score. Do not read files, call tools, or start the task before you have shown it.",
    `Original request: ${JSON.stringify(request)}`,
  ].join("\n");

  return {
    systemMessage: summary,
    hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: context },
  };
}

module.exports = { buildOutput, COMMAND };

if (require.main === module) {
  try {
    const raw = readStdinSafe();
    const payload = raw.trim() ? JSON.parse(raw) : {};
    const output = buildOutput(payload.prompt);
    if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch {
    /* fail-soft and silent */
  }
  process.exit(0);
}
