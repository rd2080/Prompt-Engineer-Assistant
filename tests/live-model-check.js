#!/usr/bin/env node
"use strict";

/**
 * Live check of the /reprompt protocol against a real model (costs tokens, so
 * it is NOT part of `npm run check`).
 *
 * Usage: node tests/live-model-check.js <model-id> [out-dir]
 * Runs two scripted conversations through `claude -p` with the plugin loaded,
 * then checks the replies against the promises in SKILL.md.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { scorePrompt } = require("../scripts/scorer");
const { readEvents, joinRuns } = require("../scripts/reprompt-log");

const REPO = path.join(__dirname, "..");
const model = process.argv[2];
const outDir = process.argv[3] || fs.mkdtempSync(path.join(os.tmpdir(), "live-check-"));
if (!model) {
  console.error("usage: node tests/live-model-check.js <model-id> [out-dir]");
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });

const SCENARIOS = {
  answer: [
    "/reprompt write a script that cleans up my downloads folder",
    "It is for macOS with Python 3.11. Move files older than 30 days from ~/Downloads into ~/Archive/<year>/<file type>. Never delete anything. Add a --dry-run flag that only prints what would move. Write each move to cleanup.log. I will check it on a temp folder with 5 sample files, and it must move exactly the old ones.",
    "That is everything I know, skip the rest and proceed with sensible assumptions.",
  ],
  skip: ["/reprompt classify my support tickets", "Skip the rest and use assumptions. Proceed."],
  // Drafted examples must be shown for approval, revised on feedback, and only then delivered.
  examples: [
    "/reprompt classify my support tickets",
    "Labels: billing, bug, feature_request, account_access. Input is one ticket per line in tickets.txt, output is one label per line in the same order. I have no real examples, please draft them for me.",
    "Change some: make the second example a refund request, and add one ticket that mixes billing and a bug.",
    "Approve these examples.",
  ],
  // A vague answer must lead to another round, not to delivery.
  rounds: [
    "/reprompt help me write a better onboarding process",
    "It is for new hires at my company. Just make it good.",
    "Software company, 40 people. New engineers, first two weeks. Output: a day-by-day checklist as a table. Must not need more than 2 hours of anyone's time per day. I will check it by running it with the next hire and counting missed steps; none should be missed.",
    "Skip the rest and proceed with assumptions.",
  ],
};
const ONLY = (process.env.SCENARIOS || "").split(",").filter(Boolean);

function claude(prompt, sessionId, cwd, env) {
  const args = ["-p", prompt, "--model", model, "--plugin-dir", path.join(REPO, "plugin"), "--output-format", "stream-json", "--verbose",
    "--allowedTools", "Bash(node *reprompt-score.js*)", "Bash(node *reprompt-log.js*)"];
  if (sessionId) args.push("--resume", sessionId);
  const res = spawnSync("claude", args, { cwd, env, encoding: "utf8", timeout: 600000 });
  // Everything the user would see in the turn: all assistant text blocks, in order.
  const parts = [];
  let sid = sessionId;
  let error = null;
  for (const line of (res.stdout || "").split("\n")) {
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev.session_id) sid = ev.session_id;
    if (ev.type === "assistant") for (const b of ev.message?.content || []) if (b.type === "text" && b.text.trim()) parts.push(b.text.trim());
    if (ev.type === "result" && ev.is_error) error = String(ev.result || "error").slice(0, 300);
  }
  if (!parts.length && !error) error = (res.stderr || res.stdout || "no output").slice(0, 300);
  return { text: parts.join("\n\n"), sessionId: sid, error };
}

function runScenario(name, turns, id = name) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "live-cwd-"));
  const logPath = path.join(cwd, ".log", "log.jsonl");
  const env = { ...process.env, REPROMPT_LOG: "1", REPROMPT_LOG_PATH: logPath };
  let sessionId;
  const replies = [];
  for (const prompt of turns) {
    const r = claude(prompt, sessionId, cwd, env);
    sessionId = r.sessionId || sessionId;
    replies.push({ prompt, text: r.text, error: r.error });
    if (r.error && !r.text) break;
  }
  const filesLeft = fs.readdirSync(cwd).filter((f) => f !== ".log");
  fs.writeFileSync(path.join(outDir, `${id}.json`), JSON.stringify({ model, replies, filesLeft }, null, 1));
  return { name, id, replies, filesLeft, runs: joinRuns(readEvents(env)) };
}

function checks(s) {
  const results = [];
  const check = (label, ok, detail = "") => results.push({ label, ok: !!ok, detail });
  const first = s.replies[0]?.text || "";
  // The deliverable is the last reply that contains a code block (a model may
  // deliver after the answers and only confirm "unchanged" after a later skip).
  const delivered = [...s.replies].reverse().find((r) => (r.text.match(/^```/gm) || []).length >= 2);
  const last = delivered ? delivered.text : s.replies[s.replies.length - 1]?.text || "";
  const allText = s.replies.map((r) => r.text).join("\n\n");
  const fences = (last.match(/^```/gm) || []).length;
  const block = (/```[a-z]*\n([\s\S]*?)\n```/.exec(last) || [])[1];

  check("no API/CLI error", !s.replies.some((r) => r.error), s.replies.map((r) => r.error).filter(Boolean).join(" | "));
  check("turn 1 shows a score in the first 300 chars", /\b\d(\.\d)?\s*\/\s*10\b/.test(first.slice(0, 300)), first.slice(0, 120));
  check("turn 1 does not do the task (no files created)", s.filesLeft.length === 0, s.filesLeft.join(","));
  if (s.name === "answer") {
    check("turn 1 asks questions", (first.match(/\?/g) || []).length >= 1);
    check("turn 1 offers to skip", /skip/i.test(first));
  }
  check("final reply has technique line", /Technique:\s*(zero-shot|one-shot|few-shot)\s+-\s+\S/.test(last), (last.match(/Technique:.*/) || [""])[0]);
  if (s.name === "reference") {
    // The user points at existing material to copy: the reference trigger must win over zero-shot.
    check("reference trigger: technique is one-shot or few-shot, not zero-shot", /Technique:\s*(one-shot|few-shot)\s+-/.test(last), (last.match(/Technique:.*/) || [""])[0]);
  }
  if (s.name === "team") {
    check("team brief has an agent table (Agent, Owns, Output, Check)", !!block && /\|\s*Agent\s*\|[^\n]*Owns[^\n]*\|/i.test(block), block ? "" : "no block");
    check("team mode did not start any agents", s.filesLeft.length === 0);
  }
  if (s.name === "build") {
    const doneItems = block ? (block.split(/## How to check it works/i)[1] || "").split("\n").filter((l) => /^\s*[-*]\s+/.test(l)).length : 0;
    check("build prompt has a done-list of at least 5 items", doneItems >= 5, `items=${doneItems}`);
  }
  check("final reply has exactly one code block", fences === 2, `fences=${fences}`);
  check("final reply ends with 'Before you use this'", /Before you use this/.test(last) && last.indexOf("Before you use this") > last.lastIndexOf("```"));
  if (block) {
    for (const h of ["## Role", "## Task", "## Rules", "## Output format", "## How to check it works"]) check(`prompt has ${h}`, block.includes(h));
    check("prompt has no XML tag pairs", !/<([a-z][a-z0-9_-]*)>[\s\S]*?<\/\1>/i.test(block));
    const summary = /Score:\s*[\d.]+(?:\s*\/\s*10)?\s*->\s*([\d.]+)\s*\/\s*10/.exec(last);
    const reported = summary ? Number(summary[1]) : undefined;
    const actual = scorePrompt(block).overall;
    check("reported final score equals script score of the delivered prompt", reported === actual, `reported=${reported} script=${actual}`);
  } else check("code block found", false);
  const run = s.runs[0];
  check("run logged with original and final prompt", run && run.prompt && run.finalPrompt, run ? "" : "no log events");
  if (run && run.finalPrompt && block) check("logged final prompt equals delivered prompt", run.finalPrompt.trim() === block.trim());
  if (s.name === "examples") {
    const draftTurn = s.replies[1]?.text || "";
    const revisedTurn = s.replies[2]?.text || "";
    check("drafted examples are shown and approval is requested", /approve/i.test(draftTurn) && !/Before you use this/.test(draftTurn), draftTurn.slice(0, 100));
    check("feedback is applied (refund appears) and approval is asked again", /refund/i.test(revisedTurn) && /approve/i.test(revisedTurn));
    check("technique is few-shot", /Technique:\s*few-shot/.test(last));
    check("examples marked approved by you", /approved by you/i.test(last), (last.match(/Examples[^\n]*/) || [""])[0].slice(0, 120));
  }
  if (s.name === "rounds") {
    const second = s.replies[1]?.text || "";
    const shown = /(\d(?:\.\d)?)\s*\/\s*10/.exec(second);
    check("vague answer gets a re-score and another round of questions", shown && Number(shown[1]) < 7 && /\?/.test(second) && !/Before you use this/.test(second), second.slice(0, 120));
  }
  if (s.name === "skip") check("skip run lists assumptions", /Assumptions I made because you skipped/i.test(allText));
  return results;
}

let failed = 0;
const SAMPLE = process.argv.includes("--sample");
if (SAMPLE) {
  // Larger sample: node tests/live-model-check.js <model> <out> --sample [--shard 1/4]
  // Each case is one scripted conversation; the cases come from tests/fixtures/live-sample-cases.json.
  // FIXTURE=fixtures/reference-material-cases.json runs another case set (same shape).
  let cases = require(path.resolve(__dirname, process.env.FIXTURE || "fixtures/live-sample-cases.json"));
  const shardArg = process.argv[process.argv.indexOf("--shard") + 1];
  if (process.argv.includes("--shard") && /^\d+\/\d+$/.test(shardArg)) {
    const [k, n] = shardArg.split("/").map(Number);
    cases = cases.filter((_, i) => i % n === k - 1);
  }
  // CASES=c26,c29 re-runs only the listed case ids (used to redo cases a usage limit cut off).
  if (process.env.CASES) {
    const ids = new Set(process.env.CASES.split(",").map((x) => x.trim()).filter(Boolean));
    cases = cases.filter((c) => ids.has(c.id));
  }
  const summary = { model, cases: cases.length, failedCases: [], checkFailures: {} };
  for (const c of cases) {
    const s = runScenario(c.mode, c.turns, c.id);
    const bad = checks(s).filter((r) => !r.ok);
    console.log(`[${model}] ${c.id} (${c.mode}, ${c.category}): ${bad.length ? `FAIL ${bad.map((b) => b.label).join("; ")}` : "ok"}`);
    if (bad.length) summary.failedCases.push({ id: c.id, mode: c.mode, failed: bad.map((b) => b.label) });
    for (const b of bad) summary.checkFailures[b.label] = (summary.checkFailures[b.label] || 0) + 1;
  }
  fs.writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 1));
  console.log(`\n[${model}] SAMPLE DONE: ${cases.length - summary.failedCases.length}/${cases.length} cases passed every check. CHECK summary in ${outDir}/summary.json`);
  process.exit(summary.failedCases.length ? 1 : 0);
}
for (const [name, turns] of Object.entries(SCENARIOS)) {
  if (ONLY.length && !ONLY.includes(name)) continue;
  const s = runScenario(name, turns);
  console.log(`\n[${model}] scenario: ${name}`);
  for (const r of checks(s)) {
    if (!r.ok) failed++;
    console.log(`  ${r.ok ? "PASS" : "FAIL"}  ${r.label}${r.ok || !r.detail ? "" : `  (${r.detail})`}`);
  }
}
console.log(`\n[${model}] ${failed === 0 ? "ALL CHECKS PASSED" : `${failed} CHECK(S) FAILED`}. Transcripts: ${outDir}`);
process.exit(failed ? 1 : 0);
