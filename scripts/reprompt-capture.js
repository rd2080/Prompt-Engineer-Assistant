#!/usr/bin/env node
"use strict";

/**
 * Copies the whole /reprompt conversation into the run log, turn by turn.
 *
 * The model's own log calls (step 9 of SKILL.md) can be blocked or skipped, and
 * a session transcript can later be rewritten or cleared. So this script copies
 * every turn into ~/.reprompter/reprompt-log.jsonl while it still exists: what
 * the user typed, every assistant reply, every question asked and what the user
 * answered or chose, every tool call with its input and result, the model, token
 * usage and session metadata.
 *
 * It runs as a Stop hook (after every assistant reply) and a SessionEnd hook, and
 * by hand with --backfill for runs logged before it existed. Nothing is sent
 * anywhere. It never blocks: any error means no output and exit 0.
 *
 * A run's turns are everything in the session from its /reprompt message up to
 * the next /reprompt message, so follow-up discussion after the first prompt is
 * delivered is kept too (that is how a run "finishes after follow-ups").
 *
 * Usage:
 *   (hook)  stdin {"session_id": "...", "transcript_path": "..."}  ->  node reprompt-capture.js --hook
 *   node reprompt-capture.js --backfill            capture every logged run whose transcript can be found
 *   node reprompt-capture.js --run <id> --transcript <file>   capture one run from a given transcript
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readEvents, appendEvent, joinRuns } = require("./reprompt-log");

const MATCH_WINDOW_MS = 120000; // a run's /reprompt message is within 2 minutes of its start event
const MAX_FIELD = 50000; // per tool result / attachment text; longer values are cut and marked
// Attachments that are the harness's own system prompt and tool lists, not run data.
const SKIP_ATTACHMENTS = new Set([
  "prompt_snapshot",
  "skill_listing",
  "deferred_tools_delta",
  "deferred_tools_record",
  "mcp_instructions_delta",
  "agent_listing_delta",
  "instructions",
  "session_context",
  "credential_org",
  "remote_session_change",
]);
const COMMAND_RE = /^\s*\/(?:reprompter:(?:reprompter|reprompt)|reprompt)(?:\s|$)/;

// Secrets are masked before anything is written to the log: common key formats, private keys,
// bearer tokens and "password=..." style pairs. A best effort, not a guarantee.
const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[redacted private key]"],
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, "[redacted key]"],
  [/\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}/g, "[redacted token]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[redacted key]"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, "[redacted token]"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g, "Bearer [redacted]"],
  [/\b(?:sk|pk|rk)[_-](?:live|test)[_-][A-Za-z0-9]{16,}/g, "[redacted key]"], // Stripe uses underscores
  [/\bAIza[0-9A-Za-z_-]{35}/g, "[redacted key]"], // Google API keys
  [/\bnpm_[A-Za-z0-9]{36}/g, "[redacted token]"], // npm access tokens
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "[redacted token]"], // JWTs
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@"']+:)[^\s@/"']+@/gi, "$1[redacted]@"], // passwords in URLs
  [/\b(Basic)\s+[A-Za-z0-9+/=]{8,}/gi, "$1 [redacted]"], // Basic auth headers
  [/((?:password|passwd|secret|token|api[_-]?key|access[_-]?key)["']?\s*[:=]\s*["']?)[^\s"',;}]{4,}/gi, "$1[redacted]"],
];

function redact(text) {
  return SECRET_PATTERNS.reduce((t, [re, to]) => t.replace(re, to), text);
}

// Tool calls that read or show a file likely to hold secrets: their results are not stored.
const SENSITIVE_RE = /(?:^|[\s"'/])\.env(?:\.[\w-]+)?(?=$|[\s"'])|\.(?:pem|key|p12|pfx|kdbx)\b|secret|credential|id_rsa|\.npmrc|\.netrc/i;
const NOT_STORED = "[not stored: this tool read a file that may hold secrets]";

function cut(value) {
  if (value === undefined || value === null) return value;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const safe = redact(text);
  if (safe.length <= MAX_FIELD) return safe === text ? value : safe;
  return `${safe.slice(0, MAX_FIELD)}\n[cut: ${text.length} characters in full]`;
}

// ids of tool calls in this run whose input points at a sensitive file or command
function sensitiveToolIds(entries) {
  const ids = new Set();
  for (const e of entries) {
    if (e.type !== "assistant" || !e.message || !Array.isArray(e.message.content)) continue;
    for (const b of e.message.content) {
      if (b && b.type === "tool_use" && SENSITIVE_RE.test(JSON.stringify(b.input || {}))) ids.add(b.id);
    }
  }
  return ids;
}

function readTranscript(file) {
  try {
    return fs
      .readFileSync(file, "utf8")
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

function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((b) => {
      if (!b) return "";
      if (b.type === "text") return b.text || "";
      if (b.type === "image") return "[image]";
      if (b.type === "document") return "[document]";
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

// Plain text of the user's own words in an entry (no tool results).
function userText(entry) {
  if (entry.type !== "user" || !entry.message) return "";
  return contentText(entry.message.content);
}

// What the user typed. A slash command is stored as <command-name>/x</command-name>
// <command-args>...</command-args>; turn it back into "/x ...".
function typedText(entry) {
  const text = userText(entry);
  const name = /<command-name>\s*([^<]*?)\s*<\/command-name>/.exec(text);
  if (!name) return text;
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text);
  return `${name[1]}${args && args[1].trim() ? ` ${args[1].trim()}` : ""}`;
}

function isRealUserMessage(entry) {
  if (entry.type !== "user" || entry.isMeta || entry.isSidechain || !entry.message) return false;
  const c = entry.message.content;
  if (Array.isArray(c) && c.length && c.every((b) => b && b.type === "tool_result")) return false;
  const text = typedText(entry).trim();
  return text.length > 0 && !text.startsWith("<local-command");
}

// One transcript entry -> one "turn" event payload (null for entries that are not run data).
function entryToTurn(entry, sensitive = new Set()) {
  const meta = {};
  for (const k of ["cwd", "gitBranch", "version", "entrypoint", "permissionMode", "userType", "promptId", "requestId"]) {
    if (entry[k] !== undefined) meta[k] = entry[k];
  }
  const base = { uuid: entry.uuid, parentUuid: entry.parentUuid, at: entry.timestamp, isSidechain: !!entry.isSidechain, meta };
  if (entry.type === "user" && entry.message) {
    const c = entry.message.content;
    const toolResults = Array.isArray(c)
      ? c.filter((b) => b && b.type === "tool_result").map((b) => ({ toolUseId: b.tool_use_id, isError: !!b.is_error, content: sensitive.has(b.tool_use_id) ? NOT_STORED : cut(contentText(b.content) || b.content) }))
      : [];
    const hidden = toolResults.some((r) => sensitive.has(r.toolUseId));
    return {
      ...base,
      role: "user",
      isMeta: !!entry.isMeta,
      text: redact(typedText(entry)),
      ...(typedText(entry) !== userText(entry) ? { rawText: redact(userText(entry)) } : {}),
      ...(toolResults.length ? { toolResults } : {}),
      ...(entry.toolUseResult !== undefined && !hidden ? { toolUseResult: cut(entry.toolUseResult) } : {}),
    };
  }
  if (entry.type === "assistant" && entry.message) {
    const c = Array.isArray(entry.message.content) ? entry.message.content : [];
    const text = c.filter((b) => b.type === "text").map((b) => b.text).join("\n");
    const thinking = c.filter((b) => b.type === "thinking" && b.thinking).map((b) => b.thinking).join("\n");
    const toolUses = c.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, input: cut(b.input) }));
    return {
      ...base,
      role: "assistant",
      model: entry.message.model,
      messageId: entry.message.id,
      stopReason: entry.message.stop_reason,
      usage: entry.message.usage,
      text: redact(text),
      ...(thinking ? { thinking: redact(thinking) } : {}),
      ...(toolUses.length ? { toolUses } : {}),
    };
  }
  if (entry.type === "attachment" && entry.attachment) {
    if (SKIP_ATTACHMENTS.has(entry.attachment.type)) return null;
    return { ...base, role: "attachment", attachmentType: entry.attachment.type, attachment: cut(entry.attachment) };
  }
  if (entry.type === "system") {
    return { ...base, role: "system", subtype: entry.subtype, text: cut(entry.content || ""), ...(entry.hookInfos ? { hookInfos: entry.hookInfos } : {}) };
  }
  return null;
}

// The slice of the transcript that belongs to one run: from its /reprompt
// message up to (not including) the next /reprompt message.
function sliceForRun(entries, start) {
  const startMs = start.ts ? Date.parse(start.ts) : NaN;
  const probe = String(start.prompt || "").trim().slice(0, 80);
  // The /reprompt message for this run: the matching one closest in time to the
  // start event (two runs can have the same prompt text).
  let from = -1;
  let best = Infinity;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!isRealUserMessage(e)) continue;
    const text = typedText(e);
    if (!COMMAND_RE.test(text) || (probe && !text.includes(probe))) continue;
    const t = Date.parse(e.timestamp);
    const gap = Number.isNaN(startMs) || Number.isNaN(t) ? 0 : Math.abs(t - startMs);
    if (gap > MATCH_WINDOW_MS) continue;
    if (gap < best) {
      best = gap;
      from = i;
    }
  }
  if (from === -1) return [];
  let to = entries.length;
  for (let i = from + 1; i < entries.length; i++) {
    if (isRealUserMessage(entries[i]) && COMMAND_RE.test(typedText(entries[i]))) {
      to = i;
      break;
    }
  }
  return entries.slice(from, to);
}

// Append turn events for entries of this run not logged yet. Returns how many were added.
function captureRun(start, transcriptPath, env = process.env, events = readEvents(env)) {
  const entries = readTranscript(transcriptPath);
  if (!entries.length) return 0;
  const slice = sliceForRun(entries, start);
  const seen = new Set(events.filter((e) => e.runId === start.runId && e.type === "turn").map((e) => e.uuid));
  const sensitive = sensitiveToolIds(slice);
  let added = 0;
  for (const entry of slice) {
    if (!entry.uuid || seen.has(entry.uuid)) continue;
    const turn = entryToTurn(entry, sensitive);
    if (!turn) continue;
    appendEvent({ type: "turn", runId: start.runId, sessionId: entry.sessionId, transcriptPath, ...turn }, env);
    seen.add(entry.uuid);
    added++;
  }
  if (added) noteLatestPrompt(start.runId, env);
  return added;
}

// When the newest prompt shown in the conversation changes, record it with its
// score, so readers without the scorer (the dashboard) see how the run ended.
function noteLatestPrompt(runId, env = process.env) {
  const events = readEvents(env).filter((e) => e.runId === runId);
  const run = joinRuns(events)[0];
  if (!run || !run.finalPromptLatest) return false;
  const last = [...events].reverse().find((e) => e.type === "latest-prompt");
  if (last && last.prompt === run.finalPromptLatest && last.status === run.status) return false;
  return appendEvent(
    { type: "latest-prompt", runId, status: run.status, prompt: run.finalPromptLatest, score: run.scoreLatest, dimensions: run.dimensionsLatest, followUps: run.followUps, deliveries: run.deliveries.length, userMessages: run.userMessageCount },
    env
  );
}

// Find a transcript for a run: the recorded path if it still has the run, else
// any transcript under ~/.claude/projects that contains its /reprompt message.
function matchGap(file, start) {
  const entries = readTranscript(file);
  const slice = sliceForRun(entries, start);
  if (!slice.length) return Infinity;
  const t = Date.parse(slice[0].timestamp);
  const s0 = Date.parse(start.ts);
  return Number.isNaN(t) || Number.isNaN(s0) ? 0 : Math.abs(t - s0);
}

// Find a transcript for a run: the recorded path if it still has the run, else
// the transcript under ~/.claude/projects whose /reprompt message is closest in time.
function findTranscript(start, projectsDir = path.join(os.homedir(), ".claude", "projects")) {
  if (start.transcriptPath && fs.existsSync(start.transcriptPath) && matchGap(start.transcriptPath, start) < Infinity) return start.transcriptPath;
  const probe = String(start.prompt || "").trim().slice(0, 80);
  if (!probe) return null;
  const needle = JSON.stringify(probe).slice(1, -1);
  let dirs = [];
  try {
    dirs = fs.readdirSync(projectsDir).map((d) => path.join(projectsDir, d));
  } catch {
    return null;
  }
  let bestFile = null;
  let bestGap = Infinity;
  for (const dir of dirs) {
    let files = [];
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")).map((f) => path.join(dir, f));
    } catch {
      continue;
    }
    for (const file of files) {
      try {
        if (!fs.readFileSync(file, "utf8").includes(needle)) continue;
      } catch {
        continue;
      }
      const gap = matchGap(file, start);
      if (gap < bestGap) {
        bestGap = gap;
        bestFile = file;
      }
    }
  }
  return bestFile;
}

// Failures never block, but they must not be silent: one line on stderr (the hook still exits 0).
function reportFailure(e) {
  process.stderr.write(`reprompt-capture: could not save the conversation to the run log: ${e && e.message}\n`);
}

function hook(payload, env = process.env) {
  const sessionId = payload.session_id;
  const transcriptPath = payload.transcript_path;
  if (!sessionId || !transcriptPath) return 0;
  const events = readEvents(env);
  const starts = events.filter((e) => e.type === "start" && (e.sessionId === sessionId || e.transcriptPath === transcriptPath));
  let added = 0;
  for (const start of starts) {
    try {
      added += captureRun(start, transcriptPath, env, events);
    } catch (e) {
      reportFailure(e); // one failed run must not stop the others
    }
  }
  return added;
}

function backfill(env = process.env, projectsDir) {
  const events = readEvents(env);
  const out = [];
  for (const start of events.filter((e) => e.type === "start")) {
    const file = findTranscript(start, projectsDir);
    if (!file) {
      out.push(`${start.runId}: no transcript with this run was found (it may have been rewritten or deleted)`);
      continue;
    }
    const n = captureRun(start, file, env, readEvents(env));
    out.push(`${start.runId}: ${n} new turn(s) from ${file}`);
  }
  return out;
}

module.exports = { noteLatestPrompt, typedText, readTranscript, entryToTurn, sliceForRun, captureRun, findTranscript, hook, backfill, isRealUserMessage, redact };

if (require.main === module) {
  const args = process.argv.slice(2);
  try {
    if (args.includes("--hook")) {
      let raw = "";
      try {
        raw = fs.readFileSync(0, "utf8");
      } catch {
        raw = "";
      }
      hook(raw.trim() ? JSON.parse(raw) : {});
    } else if (args.includes("--backfill")) {
      process.stdout.write(`${backfill().join("\n")}\n`);
    } else if (args.includes("--run")) {
      const runId = args[args.indexOf("--run") + 1];
      const file = args[args.indexOf("--transcript") + 1];
      const start = readEvents().find((e) => e.type === "start" && e.runId === runId);
      if (start && file) process.stdout.write(`${captureRun(start, file)} new turn(s)\n`);
    }
  } catch (e) {
    reportFailure(e); // fail-soft: never block, but say what went wrong
  }
  process.exit(0);
}
