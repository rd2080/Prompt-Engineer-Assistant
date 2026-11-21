#!/usr/bin/env node
"use strict";

/**
 * Workflow mode for /reprompt: `/reprompt --workflow <text>`.
 * Same protocol as normal /reprompt, but the finished prompt is also compiled
 * for a Workflow run. The command card text is built here from the real
 * exports of workflow-command.js, so the model copies it and never invents it.
 */

const path = require("node:path");
const { buildWorkflowCommand } = require("./workflow-command");

const WORKFLOW = /^--workflow(?:\s+([\s\S]*))?$/;

// Returns { arg } when the request starts with --workflow, else null.
function parseWorkflow(request) {
  const m = WORKFLOW.exec(String(request || "").trim());
  return m ? { arg: (m[1] || "").trim() } : null;
}

function buildCard(text) {
  const packet = buildWorkflowCommand(text);
  if (packet.blocked || !packet.command) {
    const hits = ((packet.risk && packet.risk.forbiddenHits) || []).join(", ");
    return {
      blocked: true,
      lines: [
        `No workflow command was built: the task touches a high-risk area (${hits || "unspecified"}).`,
        "Tell the user this in one sentence, give the plain improved prompt only, and suggest narrowing the task. Do not write a Workflow command yourself.",
      ],
    };
  }
  const outDir = path.dirname(packet.script_path);
  return {
    blocked: false,
    lines: [
      "```",
      packet.command,
      "```",
      `Script file (not written yet): ${packet.script_path}`,
      `Write it only if the user chooses to run the workflow: node "${path.join(__dirname, "workflow-command.js")}" --input ${JSON.stringify(text)} --out-dir ${outDir}`,
    ],
  };
}

function buildWorkflowContext(arg, threshold, runId) {
  const text = String(arg || "").trim();
  if (!text) {
    return {
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext:
          "The user typed /reprompt --workflow with no prompt text. Ask them which task they want compiled for a Workflow run, then continue the /reprompt protocol in WORKFLOW MODE.",
      },
    };
  }
  const card = buildCard(text);
  const summary = `Workflow mode: the finished prompt will be compiled for a Workflow run. Target score: ${threshold}+.`;
  const context = [
    "RE-PROMPT PROTOCOL START",
    "WORKFLOW MODE: the user wants the finished prompt compiled for a Workflow run.",
    "The normal /reprompt protocol still applies: score the rough prompt by script first, ask questions until the target is reached, choose the technique, and write the plain sections.",
    "The final prompt must also name the independent steps that could run in parallel, and the check each step must pass before its result is used.",
    `Rough prompt: ${text}`,
    card.blocked
      ? "Workflow command (blocked):"
      : "At the very end of your final reply add this fenced block exactly as given. Copy it; do not change or invent any part of it:",
    ...card.lines,
    "A Workflow run spends the user's model usage. Never start one yourself. Show the block and only start the run after the user chooses it.",
    ...(runId ? [`Run id for the log: ${runId}`] : []),
  ].join("\n");
  return { systemMessage: summary, hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: context } };
}

module.exports = { parseWorkflow, buildWorkflowContext };
