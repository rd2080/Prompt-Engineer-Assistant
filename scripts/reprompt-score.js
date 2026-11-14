#!/usr/bin/env node
"use strict";

/**
 * /reprompt scorer. Reads prompt text on stdin (or --text "...") and prints a
 * code-computed quality score using the same six-dimension heuristics as the
 * ambient gate. No model is involved, so the number does not depend on how
 * Claude feels about the prompt.
 *
 * Usage:  node reprompt-score.js < prompt.txt
 *         node reprompt-score.js --text "fix the bug" [--json]
 * Env:    REPROMPT_THRESHOLD  score at which a prompt counts as good (default 7)
 */

const { scorePrompt } = require("./prompt-gate");

const DEFAULT_THRESHOLD = 7;

function thresholdFromEnv(env = process.env) {
  const parsed = Number(env.REPROMPT_THRESHOLD);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 10 ? parsed : DEFAULT_THRESHOLD;
}

function evaluate(text, threshold = DEFAULT_THRESHOLD) {
  const result = scorePrompt(String(text || ""));
  return { ...result, threshold, good: result.overall >= threshold };
}

function formatReport(evaluation) {
  const rows = Object.entries(evaluation.dimensions)
    .map(([name, value]) => `| ${name} | ${value}/10 |`)
    .join("\n");
  const verdict = evaluation.good
    ? `GOOD ENOUGH (${evaluation.overall} >= ${evaluation.threshold})`
    : `NEEDS MORE DETAIL (${evaluation.overall} < ${evaluation.threshold}); weakest: ${evaluation.weakest.join(", ")}`;
  return `Prompt score: ${evaluation.overall}/10 (computed by script)\n\n| Dimension | Score |\n|---|---|\n${rows}\n\nVerdict: ${verdict}`;
}

function readStdin() {
  try {
    return require("node:fs").readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

module.exports = { evaluate, formatReport, thresholdFromEnv, DEFAULT_THRESHOLD };

if (require.main === module) {
  const args = process.argv.slice(2);
  const textIndex = args.indexOf("--text");
  const text = textIndex !== -1 ? args[textIndex + 1] || "" : readStdin();
  const evaluation = evaluate(text, thresholdFromEnv());
  process.stdout.write(
    args.includes("--json") ? `${JSON.stringify(evaluation, null, 2)}\n` : `${formatReport(evaluation)}\n`
  );
}
