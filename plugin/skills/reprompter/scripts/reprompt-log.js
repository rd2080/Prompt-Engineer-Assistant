#!/usr/bin/env node
"use strict";

/**
 * Local run log for /reprompt, so prompts can be reviewed and improved later.
 *
 * One JSON line per event in a file on this machine. Nothing is sent anywhere.
 * The prompt text IS stored here on purpose: the point is to read it again.
 *
 * Events (one run = one start + one end, joined by runId):
 *   start  written by the hook: original prompt, starting score
 *   end    written by the model at the end: final prompt, final score (computed
 *          here, from the text), question rounds, skipped, technique, examples
 *
 * Usage:
 *   node reprompt-log.js --end --run <id> --rounds 2 --skipped no \
 *        --technique few-shot --examples approved <<'RPT_EOF'
 *   <final prompt text>
 *   RPT_EOF
 *   node reprompt-log.js --show [--last 10]
 * Env: REPROMPT_LOG_PATH (file), REPROMPT_LOG=0 (turn logging off)
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { scorePrompt } = require("./scorer");

function logPath(env = process.env) {
  return env.REPROMPT_LOG_PATH || path.join(os.homedir(), ".reprompter", "reprompt-log.jsonl");
}

function enabled(env = process.env) {
  return env.REPROMPT_LOG !== "0";
}

function newRunId() {
  return crypto.randomBytes(4).toString("hex");
}

function appendEvent(event, env = process.env) {
  if (!enabled(env)) return false;
  const file = logPath(env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ ts: new Date().toISOString(), ...event })}\n`);
  return true;
}

function logStart(runId, prompt, env = process.env) {
  const { overall, dimensions } = scorePrompt(prompt);
  return appendEvent({ type: "start", runId, prompt, scoreBefore: overall, dimensions }, env);
}

function logEnd(runId, fields, finalPrompt, env = process.env) {
  const scoreAfter = scorePrompt(finalPrompt).overall;
  return appendEvent({ type: "end", runId, ...fields, finalPrompt, scoreAfter }, env);
}

function readEvents(env = process.env) {
  try {
    return fs
      .readFileSync(logPath(env), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function joinRuns(events) {
  const runs = new Map();
  for (const event of events) {
    const run = runs.get(event.runId) || { runId: event.runId };
    if (event.type === "start") Object.assign(run, { ts: event.ts, prompt: event.prompt, scoreBefore: event.scoreBefore });
    if (event.type === "end") Object.assign(run, event, { type: undefined });
    runs.set(event.runId, run);
  }
  return [...runs.values()];
}

function formatRuns(runs) {
  return runs
    .map((run, i) => {
      const lines = [`Prompt ${i + 1}: ${run.prompt || "(not recorded)"}`];
      if (run.finalPrompt) {
        lines.push(
          `Score: ${run.scoreBefore} -> ${run.scoreAfter}/10 | Technique: ${run.technique || "?"} | Rounds: ${run.rounds ?? "?"} | Skipped: ${run.skipped ?? "?"} | Examples: ${run.examples || "?"}`,
          "Final prompt:",
          run.finalPrompt
        );
      } else {
        lines.push(`Score: ${run.scoreBefore} -> (run not finished or not logged)`);
      }
      return lines.join("\n");
    })
    .join("\n\n----\n\n");
}

function argValue(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

module.exports = { logPath, enabled, newRunId, appendEvent, logStart, logEnd, readEvents, joinRuns, formatRuns };

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    if (args.includes("--show")) {
      const last = Number(argValue(args, "--last")) || 0;
      let runs = joinRuns(readEvents());
      if (last > 0) runs = runs.slice(-last);
      process.stdout.write(runs.length ? `${formatRuns(runs)}\n` : "No /reprompt runs logged yet.\n");
    } else if (args.includes("--end")) {
      const runId = argValue(args, "--run");
      const finalPrompt = fs.readFileSync(0, "utf8").replace(/\s+$/, "");
      if (runId && finalPrompt) {
        logEnd(
          runId,
          {
            rounds: Number(argValue(args, "--rounds")) || 0,
            skipped: argValue(args, "--skipped") === "yes",
            technique: argValue(args, "--technique") || "unknown",
            examples: argValue(args, "--examples") || "unknown",
          },
          finalPrompt
        );
      }
    }
  } catch {
    /* fail-soft and silent */
  }
  process.exit(0);
}
