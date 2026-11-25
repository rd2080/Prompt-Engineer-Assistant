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
 *   turn        written by reprompt-capture.js (Stop / SessionEnd hooks): one entry
 *               of the conversation each, user and assistant text, tool calls and
 *               results, AskUserQuestion choices, model, tokens, session metadata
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
 *   question: <text> | options: a; b      (one line per question)
 *   answer: <text>                        (one line per answer)
 *   === draft
 *   <full draft>
 *   RPT_EOF
 *   node reprompt-log.js --finish --run <id> --rounds 2 --skipped no --technique few-shot --examples approved <<'RPT_EOF'
 *   technique-reason: ... / considered: <technique> | yes | <why> / examples-status / assumption / still-weak / closing-question
 *   === final prompt
 *   <final prompt text>
 *   RPT_EOF
 *   (JSON payloads are still accepted for --event.)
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
const { evaluate, FINAL_FLOORS, DEFAULT_THRESHOLD } = require("./reprompt-score");
const gateOf = (text, threshold = DEFAULT_THRESHOLD, floors = {}) => evaluate(text, threshold, floors);
const { redact } = require("./redact");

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
const SCHEMA_VERSION = 3;

// Masks secret-shaped text in every string value, so no event type can bypass it
// (start, round, end, feedback, turn). Structure is kept, so the line stays valid JSON.
function scrub(value) {
  if (typeof value === "string") return redact(value);
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v)]));
  return value;
}

function appendEvent(event, env = process.env) {
  if (!enabled(env)) return false;
  const file = logPath(env);
  // Owner-only: prompts and turn contents must not be readable by other local accounts.
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // Test runs keep writing to the real log, but each entry is labelled so it can be filtered out.
  const source = env.NODE_TEST_CONTEXT ? "test" : "live";
  const line = JSON.stringify(scrub({ ts: new Date().toISOString(), v: SCHEMA_VERSION, source, ...event }));
  fs.appendFileSync(file, `${line}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600); // tighten a log written before this change
  } catch {
    /* best effort: a missing or foreign file is not a reason to fail the run */
  }
  return true;
}

function logStart(runId, prompt, env = process.env, context = {}) {
  const { overall, dimensions, weakest } = scorePrompt(prompt);
  const gate = gateOf(prompt);
  return appendEvent({ type: "start", runId, prompt, scoreBefore: overall, dimensions, weakest, gateGood: gate.good, gateBlockers: gate.blockers, rulesHash: rulesHash(), ...context }, env);
}

function logEnd(runId, fields, finalPrompt, env = process.env) {
  const { overall, dimensions, weakest } = scorePrompt(finalPrompt);
  const gate = gateOf(finalPrompt, DEFAULT_THRESHOLD, FINAL_FLOORS);
  const start = readEvents(env).find((e) => e.runId === runId && e.type === "start");
  const durationMs = start && start.ts ? Date.now() - Date.parse(start.ts) : undefined;
  return appendEvent(
    { type: "end", runId, ...fields, finalPrompt, scoreAfter: overall, dimensionsAfter: dimensions, weakestAfter: weakest, gateGoodAfter: gate.good, gateBlockersAfter: gate.blockers, durationMs },
    env
  );
}

// Free-form event (a question round, the "Before you use this" notes, ...).
// If the payload carries a full draft, it is scored here too, never by the model.
function logEvent(runId, kind, payload, env = process.env) {
  const extra = {};
  if (payload && typeof payload.draft === "string" && payload.draft.trim()) {
    const { overall, dimensions, weakest } = scorePrompt(payload.draft);
    const gate = gateOf(payload.draft);
    Object.assign(extra, { draftScore: overall, draftDimensions: dimensions, draftWeakest: weakest, draftGateGood: gate.good, draftGateBlockers: gate.blockers });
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
    else if (event.type === "turn") (run.turns = run.turns || []).push(event);
    else if (event.type === "latest-prompt") run.latestPromptEvent = event;
    else (run.otherEvents = run.otherEvents || []).push(event);
    runs.set(event.runId, run);
  }
  return [...runs.values()].map(deriveRun);
}

const FENCE_RE = /```[^\n]*\n([\s\S]*?)\n```/g;

// The longest fenced block in a message, if it is long enough to be a prompt.
function deliveredPrompt(text) {
  let best = "";
  for (const m of String(text || "").matchAll(FENCE_RE)) if (m[1].length > best.length) best = m[1];
  return best.trim().length >= 150 ? best.replace(/\s+$/, "") : "";
}

function isUserMessageTurn(t) {
  return t.role === "user" && !t.isMeta && !t.isSidechain && !t.toolResults && String(t.text || "").trim().length > 0;
}

// Pull the payloads out of reprompt-log.js calls, so a blocked or failed log
// call still leaves its data in the log.
function recoverLogCalls(turns) {
  const results = new Map();
  for (const t of turns) for (const r of t.toolResults || []) results.set(r.toolUseId, r);
  const out = [];
  for (const t of turns) {
    for (const use of t.toolUses || []) {
      const cmd = use.input && typeof use.input.command === "string" ? use.input.command : "";
      if (!/reprompt-log\.js/.test(cmd)) continue;
      const result = results.get(use.id);
      const resultText = result ? String(typeof result.content === "string" ? result.content : JSON.stringify(result.content)) : "";
      const blocked = !!(result && (result.isError || /requires? approval|can't be checked|permission|denied|obfuscation/i.test(resultText)));
      const re = /reprompt-log\.js"?\s+([^<\n]*?)<<\s*'?(\w+)'?\n([\s\S]*?)\n\2/g;
      for (const m of cmd.matchAll(re)) {
        const flags = m[1].trim();
        const kind = /--end\b/.test(flags) ? "end" : (flags.match(/--event\s+(\S+)/) || [])[1] || "unknown";
        let payload = m[3];
        try {
          payload = JSON.parse(m[3]);
        } catch {
          /* keep the text */
        }
        out.push({ at: t.at, kind, flags, payload, blocked, result: resultText.slice(0, 500) });
      }
    }
  }
  return out;
}

// Everything the log can say about a run from its turns: status, follow-ups,
// latest delivered prompt, questions and answers, tool calls, token usage.
function deriveRun(run) {
  const turns = (run.turns || []).slice().sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
  if (!turns.length) {
    run.status = run.finalPrompt ? "finished" : "open (no conversation captured)";
    return run;
  }
  run.turns = turns;
  const deliveries = [];
  for (const t of turns) {
    if (t.role !== "assistant") continue;
    const p = deliveredPrompt(t.text);
    if (p) deliveries.push({ at: t.at, uuid: t.uuid, prompt: p });
  }
  // Questions asked in text and what the user replied, one pair per user message.
  const exchanges = [];
  let asked = [];
  let first = true;
  for (const t of turns) {
    if (t.role === "assistant" && String(t.text || "").trim()) asked.push(t.text);
    if (isUserMessageTurn(t)) {
      if (!first) exchanges.push({ at: t.at, asked: asked.join("\n\n"), answered: t.text });
      first = false;
      asked = [];
    }
  }
  // AskUserQuestion calls with the choices the user made.
  const results = new Map();
  for (const t of turns) for (const r of t.toolResults || []) results.set(r.toolUseId, { ...r, structured: t.toolUseResult });
  const choices = [];
  const toolCalls = [];
  for (const t of turns) {
    for (const use of t.toolUses || []) {
      const r = results.get(use.id);
      toolCalls.push({ at: t.at, name: use.name, isError: !!(r && r.isError) });
      if (use.name === "AskUserQuestion") {
        choices.push({ at: t.at, questions: use.input && use.input.questions, answer: r ? r.content : undefined, answers: r && r.structured && r.structured.answers });
      }
    }
  }
  const usage = {};
  for (const t of turns) {
    if (t.role !== "assistant" || !t.usage) continue;
    const u = (usage[t.model || "unknown"] = usage[t.model || "unknown"] || { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0 });
    u.input += t.usage.input_tokens || 0;
    u.output += t.usage.output_tokens || 0;
    u.cacheRead += t.usage.cache_read_input_tokens || 0;
    u.cacheWrite += t.usage.cache_creation_input_tokens || 0;
    u.messages++;
  }
  const userMessages = turns.filter(isUserMessageTurn);
  const firstDelivery = deliveries[0];
  const latest = deliveries[deliveries.length - 1];
  Object.assign(run, {
    deliveries,
    exchanges,
    choices,
    toolCalls,
    usage,
    recoveredLogCalls: recoverLogCalls(turns),
    userMessageCount: userMessages.length,
    assistantMessageCount: turns.filter((t) => t.role === "assistant" && String(t.text || "").trim()).length,
    followUps: firstDelivery ? userMessages.filter((t) => String(t.at) > String(firstDelivery.at)).length : 0,
    lastTurnAt: turns[turns.length - 1].at,
    models: [...new Set(turns.map((t) => t.model).filter(Boolean))],
  });
  if (latest) {
    run.finalPromptLatest = latest.prompt;
    const s = scorePrompt(latest.prompt);
    run.scoreLatest = s.overall;
    run.dimensionsLatest = s.dimensions;
  }
  if (run.finalPrompt) {
    run.status = latest && latest.prompt.trim() !== run.finalPrompt.trim() && String(latest.at) > String(run.ts || "") ? "finished, changed in follow-up" : "finished";
  } else if (latest) {
    run.status = run.followUps > 0 ? "finished after follow-up" : "finished (end not logged)";
  } else {
    run.status = "open";
  }
  return run;
}

function formatRuns(runs, { full = false } = {}) {
  if (full) return runs.map(formatRunFull).join("\n\n==========\n\n");
  return runs
    .map((run, i) => {
      const lines = [`Prompt ${i + 1}: ${run.prompt || "(not recorded)"}`];
      lines.push(`Status: ${run.status || "?"} | messages from you: ${run.userMessageCount ?? "?"} | follow-ups after the first prompt: ${run.followUps ?? 0}`);
      if (run.finalPrompt) {
        lines.push(
          `Score: ${run.scoreBefore} -> ${run.scoreAfter}/10 | Technique: ${run.technique || "?"} | Rounds: ${run.rounds ?? "?"} | Skipped: ${run.skipped ?? "?"} | Examples: ${run.examples || "?"}`,
          "Final prompt:",
          run.finalPrompt
        );
        if (run.status === "finished, changed in follow-up") lines.push(`Latest prompt after follow-up (score ${run.scoreLatest}):`, run.finalPromptLatest);
      } else if (run.finalPromptLatest) {
        lines.push(`Score: ${run.scoreBefore} -> ${run.scoreLatest}/10 (latest prompt in the conversation; the end was not logged)`, "Latest prompt:", run.finalPromptLatest);
      } else {
        lines.push(`Score: ${run.scoreBefore} -> (no prompt delivered yet)`);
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
  out.push(block("status", { status: run.status, followUps: run.followUps, userMessages: run.userMessageCount, assistantMessages: run.assistantMessageCount, lastTurnAt: run.lastTurnAt, models: run.models, usage: run.usage }));
  if (run.finalPromptLatest && run.finalPromptLatest !== run.finalPrompt) out.push(block(`latest prompt in the conversation (score ${run.scoreLatest})`, run.finalPromptLatest));
  out.push(block("choices made with AskUserQuestion", run.choices && run.choices.length ? run.choices : undefined));
  out.push(block("log calls recovered from the conversation", run.recoveredLogCalls && run.recoveredLogCalls.length ? run.recoveredLogCalls : undefined));
  if (run.turns && run.turns.length) {
    out.push(`\n--- conversation (${run.turns.length} entries) ---`);
    for (const t of run.turns) {
      if (t.role === "user" && t.toolResults) {
        for (const r of t.toolResults) out.push(`[${t.at}] TOOL RESULT${r.isError ? " (error)" : ""}: ${String(typeof r.content === "string" ? r.content : JSON.stringify(r.content))}`);
      } else if (t.role === "user") out.push(`[${t.at}] USER: ${t.text}`);
      else if (t.role === "assistant") {
        if (t.text) out.push(`[${t.at}] ASSISTANT (${t.model || "?"}): ${t.text}`);
        for (const u of t.toolUses || []) out.push(`[${t.at}] TOOL CALL ${u.name}: ${JSON.stringify(u.input)}`);
      } else if (t.role === "attachment") out.push(`[${t.at}] ATTACHMENT ${t.attachmentType}: ${JSON.stringify(t.attachment)}`);
      else if (t.role === "system") out.push(`[${t.at}] SYSTEM ${t.subtype || ""}: ${t.text || ""}`);
    }
  }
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
  const statuses = {};
  for (const r of runs) statuses[r.status] = (statuses[r.status] || 0) + 1;
  out.push(`Run status: ${Object.entries(statuses).map(([k, n]) => `${k}: ${n}`).join(", ")}.`);
  const noTurns = runs.filter((r) => !(r.turns || []).length).map((r) => r.runId);
  if (noTurns.length) out.push(`No conversation captured for: ${noTurns.join(", ")}. Run: node reprompt-capture.js --backfill`);
  const open = runs.filter((r) => r.status && r.status.startsWith("open") && r.ts && now - Date.parse(r.ts) > 60 * 60 * 1000);
  if (open.length) out.push(`Open runs (no prompt delivered after 1 hour): ${open.map((r) => r.runId).join(", ")}.`);
  const blocked = runs.filter((r) => (r.recoveredLogCalls || []).some((c) => c.blocked)).map((r) => r.runId);
  if (blocked.length) out.push(`PROBLEM: a log call was blocked in ${blocked.join(", ")} (its data was recovered from the conversation).`);
  const modern = runs.filter((r) => r.finalPrompt && r.rulesHash);
  const noTech = modern.filter((r) => !r.techniqueDecision).map((r) => r.runId);
  const noBefore = modern.filter((r) => !r.beforeUse).map((r) => r.runId);
  const noRounds = modern.filter((r) => (r.rounds || 0) > 0 && !(r.roundDetails || []).length).map((r) => r.runId);
  const noCoverage = modern.filter((r) => !(r.beforeUse && (r.beforeUse.coverage || []).length)).map((r) => r.runId);
  if (noCoverage.length) out.push(`Note: no coverage lines logged for ${noCoverage.join(", ")} (runs before 14.1.0 never had them).`);
  const covRuns = modern.filter((r) => r.beforeUse && (r.beforeUse.coverage || []).length);
  if (covRuns.length) {
    const all = covRuns.flatMap((r) => r.beforeUse.coverage);
    out.push(`Coverage: ${all.filter((c) => c.status === "covered").length} covered, ${all.filter((c) => c.status === "assumed").length} assumed across ${covRuns.length} run(s).`);
  }
  const gateFail = modern.filter((r) => r.gateGoodAfter === false && !r.skipped).map((r) => r.runId);
  if (gateFail.length) out.push(`Note: delivered without passing the gate and without a skip: ${gateFail.join(", ")}.`);
  if (noTech.length) out.push(`PROBLEM: no technique decision logged for ${noTech.join(", ")}.`);
  if (noBefore.length) out.push(`PROBLEM: no before-use notes logged for ${noBefore.join(", ")}.`);
  if (noRounds.length) out.push(`PROBLEM: rounds were asked but no round details logged for ${noRounds.join(", ")}.`);
  if (modern.length && !noTech.length && !noBefore.length && !noRounds.length) out.push(`All ${modern.length} finished run(s) with the new logging are complete.`);
  const finished = runs.filter((r) => r.finalPrompt || r.finalPromptLatest);
  const rated = finished.filter((r) => r.feedback && r.feedback.length);
  out.push(`Feedback: ${rated.length} of ${finished.length} finished run(s) have a verdict.`);
  return out;
}


// Plain "key: value" lines (repeatable keys become lists) plus "=== name"
// sections that hold free text until the end. Used instead of JSON so the
// shell call never contains braces with quotes, which Claude Code blocks.
function parseKeyValues(raw) {
  const out = {};
  const sections = {};
  const lines = String(raw).split("\n");
  let i = 0;
  for (; i < lines.length; i++) {
    const sec = /^===\s*(.+?)\s*$/.exec(lines[i]);
    if (sec) break;
    const m = /^([A-Za-z][\w-]*):\s?(.*)$/.exec(lines[i]);
    if (!m) continue;
    const key = m[1].toLowerCase();
    (out[key] = out[key] || []).push(m[2].trim());
  }
  let name = null;
  let buf = [];
  for (; i < lines.length; i++) {
    const sec = /^===\s*(.+?)\s*$/.exec(lines[i]);
    if (sec) {
      if (name) sections[name] = buf.join("\n").replace(/\s+$/, "");
      name = sec[1].toLowerCase();
      buf = [];
    } else buf.push(lines[i]);
  }
  if (name) sections[name] = buf.join("\n").replace(/\s+$/, "");
  return { fields: out, sections };
}

const yes = (v) => /^(yes|true|y|1)$/i.test(String(v || "").trim());
const one = (fields, key) => (fields[key] || [])[0];

// A round written as key: value lines -> the round payload.
function roundFromText(raw) {
  const { fields, sections } = parseKeyValues(raw);
  const payload = {
    questions: (fields.question || []).map((q) => {
      const [question, opts] = q.split(/\s*\|\s*options:\s*/i);
      return { question: question.trim(), options: opts ? opts.split(/\s*;\s*/).filter(Boolean) : [] };
    }),
    answers: fields.answer || [],
  };
  if (one(fields, "round")) payload.round = Number(one(fields, "round")) || one(fields, "round");
  if (one(fields, "skip-chosen") !== undefined) payload.skipChosen = yes(one(fields, "skip-chosen"));
  if (sections.draft) payload.draft = sections.draft;
  for (const [k, v] of Object.entries(fields)) if (!["round", "question", "answer", "skip-chosen"].includes(k)) payload[k] = v.length === 1 ? v[0] : v;
  return payload;
}

// The --finish block -> technique decision, before-use notes and final prompt.
function finishFromText(raw) {
  const { fields, sections } = parseKeyValues(raw);
  const considered = (fields.considered || []).map((line) => {
    const [technique, matched, ...why] = line.split(/\s*\|\s*/);
    return { technique: (technique || "").trim(), matched: yes(matched), why: why.join(" | ").trim() };
  });
  const coverage = (fields.coverage || []).map((line) => {
    const [item, status, ...source] = line.split(/\s*\|\s*/);
    return { item: (item || "").trim(), status: (status || "").trim(), source: source.join(" | ").trim() };
  });
  return {
    reason: one(fields, "technique-reason"),
    considered,
    beforeUse: {
      coverage,
      examplesStatus: one(fields, "examples-status"),
      assumptions: fields.assumption || [],
      stillWeak: fields["still-weak"] || [],
      closingQuestion: one(fields, "closing-question"),
    },
    finalPrompt: sections["final prompt"] || "",
  };
}

function argValue(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

module.exports = { parseKeyValues, roundFromText, finishFromText, deriveRun, deliveredPrompt, recoverLogCalls, SCHEMA_VERSION, checkLog, logPath, enabled, rulesHash, formatRunFull, newRunId, appendEvent, logStart, logEnd, logEvent, readEvents, joinRuns, formatRuns, purgeRun };

// Removes every line of one run from the log. Returns the number of lines removed.
// Written to a temp file and renamed, so a crash cannot leave a half-written log.
function purgeRun(runId, env = process.env) {
  if (!runId) return 0;
  const file = logPath(env);
  let lines;
  try {
    lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  } catch {
    return 0;
  }
  const keep = lines.filter((line) => {
    try {
      return JSON.parse(line).runId !== runId;
    } catch {
      return true; // never drop a line we cannot read
    }
  });
  const removed = lines.length - keep.length;
  if (removed === 0) return 0;
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, keep.map((l) => `${l}\n`).join(""), { mode: 0o600 });
  fs.renameSync(tmp, file);
  return removed;
}

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    if (args.includes("--purge")) {
      const id = argValue(args, "--purge");
      const removed = purgeRun(id);
      process.stdout.write(removed ? `Removed ${removed} line(s) for run ${id}.\n` : `No lines found for run ${id}.\n`);
    } else if (args.includes("--show")) {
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
          // key: value lines (the documented format); a round gets its own mapping.
          payload = kind === "round" ? roundFromText(raw) : { ...Object.fromEntries(Object.entries(parseKeyValues(raw).fields).map(([k, v]) => [k, v.length === 1 ? v[0] : v])), ...parseKeyValues(raw).sections };
          if (!Object.keys(payload).length) payload = { text: raw }; // keep the text whatever it is
          payload.rawText = raw;
        }
        logEvent(runId, kind, payload && typeof payload === "object" && !Array.isArray(payload) ? payload : { value: payload });
      }
    } else if (args.includes("--finish")) {
      const runId = argValue(args, "--run");
      const raw = fs.readFileSync(0, "utf8");
      const f = finishFromText(raw);
      const technique = argValue(args, "--technique") || "unknown";
      if (runId) {
        logEvent(runId, "technique", { chosen: technique, reason: f.reason, considered: f.considered });
        logEvent(runId, "before-use", f.beforeUse);
        if (f.finalPrompt) {
          logEnd(
            runId,
            {
              rounds: Number(argValue(args, "--rounds")) || 0,
              skipped: argValue(args, "--skipped") === "yes",
              technique,
              techniqueReason: f.reason || argValue(args, "--technique-reason") || undefined,
              model: argValue(args, "--model") || undefined,
              examples: argValue(args, "--examples") || "unknown",
            },
            f.finalPrompt
          );
        } else {
          appendEvent({ type: "finish-text", runId, text: raw }); // nothing parsed: keep it whole
        }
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
