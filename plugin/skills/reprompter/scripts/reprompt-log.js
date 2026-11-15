#!/usr/bin/env node
"use strict";

/**
 * Local run log for /reprompt, so prompts can be reviewed and improved later.
 *
 * One JSON line per event in a file on this machine. Nothing is sent anywhere.
 * The prompt text IS stored here on purpose: the point is to read it again.
 *
 * Events (one run = one start, any number of round/before-use events, one end,
 * all joined by runId):
 *   start       written by the hook: original prompt, starting score, per-dimension
 *               scores, weakest, session id, working folder, transcript path
 *   round       written by the model after each question round: the questions
 *               asked (with options), the user's answers, the re-scored draft
 *   before-use  written by the model just before the final reply: examples
 *               status, assumptions, still-weak notes, closing question
 *   end         written by the model at the end: final prompt, final score and
 *               per-dimension scores (computed here, from the text), rounds,
 *               skipped, technique and its reason, examples, duration
 *   technique   written by the model with the end event: the technique it chose,
 *               why, and each technique it considered with why it matched or not
 *   feedback    written later, by the user or by Claude on the user's word:
 *               verdict (good/ok/bad) and a note, via --feedback
 * More event kinds can be added with --event; unknown kinds are kept as they are.
 * Every start event also carries rulesHash: a short hash of SKILL.md and the
 * scorer, so runs can be grouped by which version of the rules produced them.
 *
 * Usage:
 *   node reprompt-log.js --end --run <id> --rounds 2 --skipped no \
 *        --technique few-shot --technique-reason "<why>" --examples approved <<'RPT_EOF'
 *   <final prompt text>
 *   RPT_EOF
 *   node reprompt-log.js --event round --run <id> <<'RPT_EOF'
 *   {"questions":[...],"answers":[...],"draft":"<full draft>"}
 *   RPT_EOF
 *   node reprompt-log.js --show [--last 10] [--full]   (--full prints every field, untruncated)
 *   node reprompt-log.js --feedback --run <id|last> --verdict good|ok|bad --note "..."
 *   node reprompt-log.js --check   (health check: unfinished runs, missing decision/round/notes events, versions)
 *   node reprompt-log.js --export [--db file.db] [--csv folder]   (see reprompt-export.js)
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

// Short hash of the rules in force (SKILL.md plus the scorer), so a run can be
// tied to the version of the rules that produced it. Empty string if unreadable.
function rulesHash() {
  try {
    const h = crypto.createHash("sha256");
    for (const file of [path.join(__dirname, "..", "SKILL.md"), path.join(__dirname, "scorer.js")]) {
      h.update(fs.readFileSync(file));
    }
    return h.digest("hex").slice(0, 12);
  } catch {
    return "";
  }
}

function newRunId() {
  return crypto.randomBytes(4).toString("hex");
}

// Version of the event format. Events written before versioning have no "v"
// and are treated as version 1. Bump this when a field changes meaning.
const SCHEMA_VERSION = 2;

function appendEvent(event, env = process.env) {
  if (!enabled(env)) return false;
  const file = logPath(env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ ts: new Date().toISOString(), v: SCHEMA_VERSION, ...event })}\n`);
  return true;
}

function logStart(runId, prompt, env = process.env, context = {}) {
  const { overall, dimensions, weakest } = scorePrompt(prompt);
  return appendEvent({ type: "start", runId, prompt, scoreBefore: overall, dimensions, weakest, rulesHash: rulesHash(), ...context }, env);
}

function logEnd(runId, fields, finalPrompt, env = process.env) {
  const { overall, dimensions, weakest } = scorePrompt(finalPrompt);
  const start = readEvents(env).find((e) => e.runId === runId && e.type === "start");
  const durationMs = start && start.ts ? Date.now() - Date.parse(start.ts) : undefined;
  return appendEvent(
    { type: "end", runId, ...fields, finalPrompt, scoreAfter: overall, dimensionsAfter: dimensions, weakestAfter: weakest, durationMs },
    env
  );
}

// Free-form event (a question round, the "Before you use this" notes, ...).
// If the payload carries a full draft, it is scored here too, never by the model.
function logEvent(runId, kind, payload, env = process.env) {
  const extra = {};
  if (payload && typeof payload.draft === "string" && payload.draft.trim()) {
    const { overall, dimensions, weakest } = scorePrompt(payload.draft);
    Object.assign(extra, { draftScore: overall, draftDimensions: dimensions, draftWeakest: weakest });
    if (kind === "round") {
      // How much this round moved the score: against the previous draft, or the starting score.
      const before = readEvents(env).filter((e) => e.runId === runId);
      const prev = [...before].reverse().find((e) => typeof e.draftScore === "number") || before.find((e) => e.type === "start");
      const prevScore = prev ? (typeof prev.draftScore === "number" ? prev.draftScore : prev.scoreBefore) : undefined;
      if (typeof prevScore === "number") Object.assign(extra, { scoreFrom: prevScore, scoreDelta: Math.round((overall - prevScore) * 10) / 10 });
    }
  }
  return appendEvent({ type: kind, runId, ...payload, ...extra }, env);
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
    if (event.type === "start") Object.assign(run, event, { type: undefined });
    else if (event.type === "end") Object.assign(run, event, { type: undefined });
    else if (event.type === "round") (run.roundDetails = run.roundDetails || []).push(event);
    else if (event.type === "before-use") run.beforeUse = event;
    else if (event.type === "technique") run.techniqueDecision = event;
    else if (event.type === "feedback") (run.feedback = run.feedback || []).push(event);
    else (run.otherEvents = run.otherEvents || []).push(event);
    runs.set(event.runId, run);
  }
  return [...runs.values()];
}

function formatRuns(runs, { full = false } = {}) {
  if (full) return runs.map(formatRunFull).join("\n\n==========\n\n");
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
      for (const [n, round] of (run.roundDetails || []).entries()) {
        lines.push(`Round ${n + 1}: draft score ${round.draftScore ?? "?"}; ${(round.questions || []).length} question(s), ${(round.answers || []).length} answer(s)`);
      }
      if (run.beforeUse) lines.push(`Before-use notes recorded (examples: ${run.beforeUse.examplesStatus || "?"}, assumptions: ${(run.beforeUse.assumptions || []).length})`);
      return lines.join("\n");
    })
    .join("\n\n----\n\n");
}

function block(title, value) {
  if (value === undefined || value === null || value === "") return "";
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return `\n[${title}]\n${text}`;
}

// Everything recorded for one run, nothing shortened.
function formatRunFull(run) {
  const out = [`RUN ${run.runId}  ${run.ts || ""}`];
  const meta = { sessionId: run.sessionId, cwd: run.cwd, transcriptPath: run.transcriptPath, pluginVersion: run.pluginVersion, rulesHash: run.rulesHash, model: run.model, durationMs: run.durationMs, command: run.command };
  out.push(block("meta", Object.fromEntries(Object.entries(meta).filter(([, v]) => v !== undefined))));
  out.push(block("original prompt", run.prompt));
  out.push(block(`score before ${run.scoreBefore}`, { dimensions: run.dimensions, weakest: run.weakest }));
  for (const [n, r] of (run.roundDetails || []).entries()) {
    out.push(`\n--- round ${r.round ?? n + 1}: draft score ${r.draftScore ?? "?"} (from ${r.scoreFrom ?? "?"}, change ${r.scoreDelta ?? "?"}) ---`);
    out.push(block("questions", r.questions));
    out.push(block("answers", r.answers));
    if (r.skipChosen !== undefined) out.push(`[skip chosen] ${r.skipChosen}`);
    out.push(block("draft", r.draft));
    out.push(block("draft dimensions", r.draftDimensions));
    const known = new Set(["type", "runId", "ts", "round", "questions", "answers", "skipChosen", "draft", "draftScore", "draftDimensions", "draftWeakest", "scoreFrom", "scoreDelta"]);
    const rest = Object.fromEntries(Object.entries(r).filter(([k]) => !known.has(k)));
    if (Object.keys(rest).length) out.push(block("other round fields", rest));
  }
  out.push(block("technique decision", run.techniqueDecision));
  out.push(block("before you use this", run.beforeUse));
  out.push(block("final prompt", run.finalPrompt));
  out.push(block(`score after ${run.scoreAfter}`, { dimensions: run.dimensionsAfter, weakest: run.weakestAfter, technique: run.technique, techniqueReason: run.techniqueReason, rounds: run.rounds, skipped: run.skipped, examples: run.examples }));
  out.push(block("feedback", run.feedback));
  out.push(block("other events", run.otherEvents));
  return out.filter(Boolean).join("\n");
}

// Health check of the log: what is missing or unfinished, so gaps in tracking show up early.
function checkLog(env = process.env, now = Date.now()) {
  const file = logPath(env);
  let rawLines = [];
  try {
    rawLines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  } catch {
    return [`No log file at ${file} yet.`];
  }
  const events = readEvents(env);
  const runs = joinRuns(events);
  const out = [`Log: ${file}`, `${rawLines.length} line(s), ${events.length} readable event(s), ${runs.length} run(s).`];
  if (rawLines.length > events.length) out.push(`PROBLEM: ${rawLines.length - events.length} line(s) are not valid JSON and are ignored.`);
  const versions = {};
  for (const e of events) versions[e.v || 1] = (versions[e.v || 1] || 0) + 1;
  out.push(`Event format versions: ${Object.entries(versions).map(([v, n]) => `v${v}: ${n}`).join(", ")} (current v${SCHEMA_VERSION}).`);
  const hashes = {};
  for (const r of runs) if (r.rulesHash) hashes[r.rulesHash] = (hashes[r.rulesHash] || 0) + 1;
  out.push(`Rules versions seen: ${Object.keys(hashes).length ? Object.entries(hashes).map(([h, n]) => `${h} (${n} run${n > 1 ? "s" : ""})`).join(", ") : "none recorded yet"}.`);
  const open = runs.filter((r) => !r.finalPrompt && r.ts && now - Date.parse(r.ts) > 60 * 60 * 1000);
  if (open.length) out.push(`Unfinished runs (no end event after 1 hour): ${open.map((r) => r.runId).join(", ")}. Normal if you abandoned them.`);
  const modern = runs.filter((r) => r.finalPrompt && r.rulesHash);
  const noTech = modern.filter((r) => !r.techniqueDecision).map((r) => r.runId);
  const noBefore = modern.filter((r) => !r.beforeUse).map((r) => r.runId);
  const noRounds = modern.filter((r) => (r.rounds || 0) > 0 && !(r.roundDetails || []).length).map((r) => r.runId);
  if (noTech.length) out.push(`PROBLEM: no technique decision logged for ${noTech.join(", ")}.`);
  if (noBefore.length) out.push(`PROBLEM: no before-use notes logged for ${noBefore.join(", ")}.`);
  if (noRounds.length) out.push(`PROBLEM: rounds were asked but no round details logged for ${noRounds.join(", ")}.`);
  if (modern.length && !noTech.length && !noBefore.length && !noRounds.length) out.push(`All ${modern.length} finished run(s) with the new logging are complete.`);
  const finished = runs.filter((r) => r.finalPrompt);
  const rated = finished.filter((r) => r.feedback && r.feedback.length);
  out.push(`Feedback: ${rated.length} of ${finished.length} finished run(s) have a verdict.`);
  return out;
}

function argValue(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

module.exports = { SCHEMA_VERSION, checkLog, logPath, enabled, rulesHash, formatRunFull, newRunId, appendEvent, logStart, logEnd, logEvent, readEvents, joinRuns, formatRuns };

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    if (args.includes("--show")) {
      const last = Number(argValue(args, "--last")) || 0;
      let runs = joinRuns(readEvents());
      if (last > 0) runs = runs.slice(-last);
      process.stdout.write(runs.length ? `${formatRuns(runs, { full: args.includes("--full") })}\n` : "No /reprompt runs logged yet.\n");
    } else if (args.includes("--feedback")) {
      let runId = argValue(args, "--run");
      if (runId === "last" || !runId) {
        const runs = joinRuns(readEvents());
        runId = runs.length ? runs[runs.length - 1].runId : undefined;
      }
      const verdict = argValue(args, "--verdict");
      if (runId && ["good", "ok", "bad"].includes(verdict)) {
        appendEvent({ type: "feedback", runId, verdict, note: argValue(args, "--note") || "" });
      }
    } else if (args.includes("--check")) {
      process.stdout.write(`${checkLog().join("\n")}\n`);
    } else if (args.includes("--export")) {
      const { exportAll } = require("./reprompt-export");
      const result = exportAll(readEvents(), { db: argValue(args, "--db"), csv: argValue(args, "--csv") });
      process.stdout.write(`${result.join("\n")}\n`);
    } else if (args.includes("--event")) {
      const runId = argValue(args, "--run");
      const kind = argValue(args, "--event");
      const raw = fs.readFileSync(0, "utf8").trim();
      if (runId && kind && raw) {
        let payload;
        try {
          payload = JSON.parse(raw);
        } catch {
          payload = { text: raw }; // keep the text even if it is not valid JSON
        }
        logEvent(runId, kind, payload && typeof payload === "object" && !Array.isArray(payload) ? payload : { value: payload });
      }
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
            techniqueReason: argValue(args, "--technique-reason") || undefined,
            model: argValue(args, "--model") || undefined,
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
