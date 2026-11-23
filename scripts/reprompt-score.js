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
 *         REPROMPT_MIN_DIMENSION (default 3), REPROMPT_MIN_SPECIFICITY (default 5)
 *
 * A prompt is only good when the overall score reaches the threshold AND no
 * dimension is below the floor (3) AND specificity is at least 5. Format and
 * keywords alone can push the overall score up, so the floors stop a templated
 * prompt with no concrete detail from ending the questions early.
 */

const { scorePrompt } = require("./scorer");

const DEFAULT_THRESHOLD = 7;
const DEFAULT_MIN_DIMENSION = 3;
const DEFAULT_MIN_SPECIFICITY = 5;

function thresholdFromEnv(env = process.env) {
  const parsed = Number(env.REPROMPT_THRESHOLD);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 10 ? parsed : DEFAULT_THRESHOLD;
}

function floorFromEnv(name, fallback, env = process.env) {
  const parsed = Number(env[name]);
  return env[name] !== undefined && env[name] !== "" && Number.isFinite(parsed) && parsed >= 0 && parsed <= 10 ? parsed : fallback;
}

// Final prompts are held to stricter floors than the user's raw request. Templated
// prompts can clear the plain gate with no checkable success test, so verifiability
// must reach 5 and specificity 6 before a delivered prompt counts as good.
const FINAL_FLOORS = { minSpecificity: 6, byDimension: { verifiability: 5 } };

function evaluate(text, threshold = DEFAULT_THRESHOLD, floors = {}) {
  const minDimension = floors.minDimension ?? DEFAULT_MIN_DIMENSION;
  const minSpecificity = floors.minSpecificity ?? DEFAULT_MIN_SPECIFICITY;
  const byDimension = floors.byDimension || {};
  const result = scorePrompt(String(text || ""));
  const floorOf = (name) => {
    if (byDimension[name] !== undefined) return Math.max(minDimension, byDimension[name]);
    return name === "specificity" ? Math.max(minDimension, minSpecificity) : minDimension;
  };
  const blockers = Object.entries(result.dimensions)
    .map(([name, value]) => ({ name, value, floor: floorOf(name) }))
    .filter((d) => d.value < d.floor)
    .map((d) => `${d.name} ${d.value}/10 is under ${d.floor}`);
  const reachedScore = result.overall >= threshold;
  return { ...result, threshold, minDimension, minSpecificity, blockers, good: reachedScore && blockers.length === 0 };
}

function formatReport(evaluation) {
  const rows = Object.entries(evaluation.dimensions)
    .map(([name, value]) => `| ${name} | ${value}/10 |`)
    .join("\n");
  const blockers = evaluation.blockers || [];
  const verdict = evaluation.good
    ? `GOOD ENOUGH (${evaluation.overall} >= ${evaluation.threshold}, no dimension under its floor). The coverage checklist still applies before you stop.`
    : evaluation.overall < evaluation.threshold
      ? `NEEDS MORE DETAIL (${evaluation.overall} < ${evaluation.threshold}); weakest: ${evaluation.weakest.join(", ")}${blockers.length ? `; also: ${blockers.join(", ")}` : ""}`
      : `NEEDS MORE DETAIL (score ${evaluation.overall} reached ${evaluation.threshold}, but ${blockers.join(", ")}). Keep asking about those dimensions with real content from the user.`;
  return `Prompt score: ${evaluation.overall}/10 (computed by script)\n\n| Dimension | Score |\n|---|---|\n${rows}\n\nVerdict: ${verdict}`;
}

function readStdin() {
  try {
    return require("node:fs").readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

module.exports = { evaluate, formatReport, thresholdFromEnv, floorFromEnv, FINAL_FLOORS, DEFAULT_THRESHOLD, DEFAULT_MIN_DIMENSION, DEFAULT_MIN_SPECIFICITY };

if (require.main === module) {
  const args = process.argv.slice(2);
  const textIndex = args.indexOf("--text");
  const text = textIndex !== -1 ? args[textIndex + 1] || "" : readStdin();
  const finalMode = args.includes("--final");
  const evaluation = evaluate(text, thresholdFromEnv(), {
    minDimension: floorFromEnv("REPROMPT_MIN_DIMENSION", DEFAULT_MIN_DIMENSION),
    minSpecificity: floorFromEnv("REPROMPT_MIN_SPECIFICITY", DEFAULT_MIN_SPECIFICITY),
    ...(finalMode ? FINAL_FLOORS : {}),
  });
  process.stdout.write(
    args.includes("--json") ? `${JSON.stringify(evaluation, null, 2)}\n` : `${formatReport(evaluation)}\n`
  );
}
