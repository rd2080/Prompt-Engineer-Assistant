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
const { newRunId, logStart } = require("./reprompt-log");
const { loadFacts, formatForContext, memoryPath } = require("./project-memory");

// The command as typed (/reprompt) or as the slash menu lists it (/reprompter:reprompter).
const COMMAND = /^\s*\/(?:reprompter:(?:reprompter|reprompt)|reprompt)(?:\s+([\s\S]*))?$/;

function pluginVersion() {
  try {
    const dir = __dirname;
    for (const rel of ["../../../.claude-plugin/plugin.json", "../package.json"]) {
      try {
        return JSON.parse(require("node:fs").readFileSync(require("node:path").join(dir, rel), "utf8")).version;
      } catch {
        /* try the next location */
      }
    }
  } catch {
    /* ignore */
  }
  return undefined;
}
const PLUGIN_VERSION = pluginVersion();

function readStdinSafe() {
  try {
    return require("node:fs").readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function buildOutput(prompt, env = process.env, runId = null, cwd = null) {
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

  const projectDir = cwd || process.cwd();
  const facts = loadFacts(projectDir, env);
  const memoryOn = String(env.REPROMPT_MEMORY || "") !== "0";
  const memoryLines = [];
  if (facts.length) {
    memoryLines.push(
      `Remembered project facts (from ${memoryPath(projectDir)}):`,
      formatForContext(facts),
      "Do not ask the user about these again. Use them to fill the prompt. If one looks out of date for this request, confirm it in one short question.",
    );
  }
  if (memoryOn) {
    memoryLines.push(
      "Project memory: if the user states a stable project fact during this run (stack, conventions, test command, audience), save it with ONE silent command after your final reply: " +
        `node "${__dirname}/project-memory.js" --cwd "${projectDir}" --set key=value (short lowercase key, value under 300 characters). ` +
        "Never save secrets, passwords or tokens. Tell the user in the \"Before you use this\" section which facts you saved.",
    );
  }

  const context = [
    "RE-PROMPT PROTOCOL START",
    summary,
    evaluation.good
      ? "The prompt already meets the target. Say so, then go to the technique step."
      : "The prompt is below the target. Ask questions in rounds until the script score reaches the target. Every round must include the option to skip the rest and proceed with assumptions.",
    "Your first words to the user must restate this score. Do not read files, call tools, or start the task before you have shown it.",
    `Original request: ${JSON.stringify(request)}`,
    ...(runId ? [`Run id for the log: ${runId}`] : []),
    ...memoryLines,
  ].join("\n");

  return {
    systemMessage: facts.length ? `${summary} Remembered ${facts.length} project fact${facts.length === 1 ? "" : "s"}.` : summary,
    hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: context },
  };
}

module.exports = { buildOutput, COMMAND };

if (require.main === module) {
  try {
    const raw = readStdinSafe();
    const payload = raw.trim() ? JSON.parse(raw) : {};
    const runId = newRunId();
    const output = buildOutput(payload.prompt, process.env, runId, payload.cwd);
    if (output) {
      try {
        const request = (COMMAND.exec(String(payload.prompt || ""))[1] || "").trim();
        if (request) {
          logStart(runId, request, process.env, {
            sessionId: payload.session_id,
            cwd: payload.cwd,
            transcriptPath: payload.transcript_path,
            permissionMode: payload.permission_mode,
            command: String(payload.prompt || "").trim().split(/\s+/)[0],
            pluginVersion: PLUGIN_VERSION,
          });
        }
      } catch {
        /* logging must never block the prompt */
      }
    }
    if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch {
    /* fail-soft and silent */
  }
  process.exit(0);
}
