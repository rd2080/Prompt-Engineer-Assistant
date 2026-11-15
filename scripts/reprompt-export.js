#!/usr/bin/env node
"use strict";

/**
 * Builds an analysis copy of the /reprompt run log. The JSONL file stays the
 * source of truth; this rebuilds a SQLite file (and optional CSV files) from it
 * every time, so the copy can never drift out of sync.
 *
 *   node reprompt-log.js --export                       -> ~/.reprompter/reprompt.db
 *   node reprompt-log.js --export --db runs.db --csv out/
 *
 * Tables: meta (export time, counts, event version), runs (one row per run),
 * rounds (one row per question round),
 * technique_considered (one row per technique weighed), events (every raw event).
 * CSV files: runs.csv, rounds.csv, technique_considered.csv, for a spreadsheet.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { joinRuns } = require("./reprompt-log");

const RUN_COLUMNS = [
  "runId", "ts", "prompt", "scoreBefore", "scoreAfter", "rounds", "skipped", "technique", "techniqueReason",
  "examples", "finalPrompt", "durationMs", "model", "sessionId", "cwd", "transcriptPath", "pluginVersion", "rulesHash",
  "weakest", "weakestAfter", "dimensionsBefore", "dimensionsAfter", "feedbackVerdict", "feedbackNote", "beforeUse",
];
const ROUND_COLUMNS = ["runId", "round", "scoreFrom", "draftScore", "scoreDelta", "skipChosen", "questions", "answers", "draft", "draftDimensions"];
const CONSIDERED_COLUMNS = ["runId", "technique", "matched", "why"];

function text(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number" || typeof value === "string") return value;
  return JSON.stringify(value);
}

function toTables(events) {
  const runs = joinRuns(events);
  const runRows = [];
  const roundRows = [];
  const consideredRows = [];
  for (const run of runs) {
    const feedback = (run.feedback || [])[run.feedback ? run.feedback.length - 1 : 0];
    const row = {
      ...run,
      dimensionsBefore: run.dimensions,
      feedbackVerdict: feedback && feedback.verdict,
      feedbackNote: feedback && feedback.note,
      beforeUse: run.beforeUse && { ...run.beforeUse, type: undefined, runId: undefined, ts: undefined },
    };
    runRows.push(Object.fromEntries(RUN_COLUMNS.map((c) => [c, text(row[c])])));
    for (const [n, r] of (run.roundDetails || []).entries()) {
      roundRows.push(Object.fromEntries(ROUND_COLUMNS.map((c) => [c, text(c === "round" ? r.round ?? n + 1 : c === "runId" ? run.runId : r[c])])));
    }
    const considered = run.techniqueDecision && run.techniqueDecision.considered;
    for (const item of Array.isArray(considered) ? considered : []) {
      consideredRows.push(Object.fromEntries(CONSIDERED_COLUMNS.map((c) => [c, text(c === "runId" ? run.runId : item[c])])));
    }
  }
  return { runRows, roundRows, consideredRows };
}

function csvCell(value) {
  if (value === null || value === undefined) return "";
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(columns, rows) {
  return [columns.join(","), ...rows.map((r) => columns.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n";
}

function writeDb(file, events, tables) {
  const { DatabaseSync } = require("node:sqlite");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.rmSync(file, { force: true });
  const db = new DatabaseSync(file);
  const create = (name, cols) => db.exec(`CREATE TABLE ${name} (${cols.map((c) => `"${c}"`).join(", ")})`);
  create("runs", RUN_COLUMNS);
  create("rounds", ROUND_COLUMNS);
  create("technique_considered", CONSIDERED_COLUMNS);
  db.exec('CREATE TABLE events ("seq" INTEGER, "ts" TEXT, "type" TEXT, "runId" TEXT, "json" TEXT)');
  const insert = (name, cols, row) =>
    db.prepare(`INSERT INTO ${name} (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`).run(...cols.map((c) => row[c] ?? null));
  tables.runRows.forEach((r) => insert("runs", RUN_COLUMNS, r));
  tables.roundRows.forEach((r) => insert("rounds", ROUND_COLUMNS, r));
  tables.consideredRows.forEach((r) => insert("technique_considered", CONSIDERED_COLUMNS, r));
  db.exec('CREATE TABLE meta ("key" TEXT, "value" TEXT)');
  const meta = {
    exportedAt: new Date().toISOString(),
    runs: tables.runRows.length,
    events: events.length,
    highestEventVersion: Math.max(1, ...events.map((e) => e.v || 1)),
    note: "Rebuilt from the JSONL log on every export. Edit the log, not this file.",
  };
  Object.entries(meta).forEach(([k, v]) => db.prepare("INSERT INTO meta VALUES (?,?)").run(k, String(v)));
  events.forEach((e, i) => db.prepare("INSERT INTO events VALUES (?,?,?,?,?)").run(i + 1, e.ts ?? null, e.type ?? null, e.runId ?? null, JSON.stringify(e)));
  db.close();
}

function exportAll(events, { db, csv } = {}) {
  const tables = toTables(events);
  const messages = [`${tables.runRows.length} run(s), ${tables.roundRows.length} round(s), ${events.length} event(s).`];
  const dbFile = db || path.join(os.homedir(), ".reprompter", "reprompt.db");
  try {
    writeDb(dbFile, events, tables);
    messages.push(`SQLite: ${dbFile}`);
  } catch (error) {
    messages.push(`SQLite not written (${error.message}). CSV export still works with --csv <folder>.`);
  }
  if (csv) {
    fs.mkdirSync(csv, { recursive: true });
    fs.writeFileSync(path.join(csv, "runs.csv"), toCsv(RUN_COLUMNS, tables.runRows));
    fs.writeFileSync(path.join(csv, "rounds.csv"), toCsv(ROUND_COLUMNS, tables.roundRows));
    fs.writeFileSync(path.join(csv, "technique_considered.csv"), toCsv(CONSIDERED_COLUMNS, tables.consideredRows));
    messages.push(`CSV: ${csv}/runs.csv, rounds.csv, technique_considered.csv`);
  }
  return messages;
}

module.exports = { exportAll, toTables, toCsv };
