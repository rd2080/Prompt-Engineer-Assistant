"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { analyzeFeedback } = require("./reprompt-insights");

const CLI = path.join(__dirname, "reprompt-insights.js");

function run(id, before, after, rounds, verdict, note, dims) {
  return { runId: id, scoreBefore: before, scoreAfter: after, rounds, dimensionsAfter: dims, feedback: verdict ? [{ type: "feedback", verdict, note }] : undefined };
}

const runs = [
  run("a", 2, 8, 2, "good", "great", { clarity: 8, constraints: 6 }),
  run("b", 3, 5, 1, "good", "fine to me", { clarity: 5, constraints: 2 }),
  run("c", 4, 8, 0, "bad", "too vague", { clarity: 7, constraints: 9 }),
  run("d", 2, 4, 1, "bad", "", { clarity: 4 }),
  run("e", 1, 7, 3, "ok", "", {}),
  run("f", 1, 7, 1, null),
];

test("counts, averages and disagreements", () => {
  const a = analyzeFeedback(runs);
  assert.equal(a.ratedRuns, 5);
  assert.equal(a.perVerdict.good.count, 2);
  assert.equal(a.perVerdict.good.avgFinalScore, 6.5);
  assert.equal(a.perVerdict.good.avgScoreGain, 4);
  assert.equal(a.perVerdict.good.avgRounds, 1.5);
  assert.equal(a.perVerdict.ok.count, 1);
  assert.deepEqual(a.disagreements.goodButLowScore.map((d) => d.runId), ["b"]);
  assert.deepEqual(a.disagreements.badButHighScore.map((d) => d.runId), ["c"]);
  assert.equal(a.disagreements.badButHighScore[0].note, "too vague");
});

test("suggestions are plain sentences naming the dimension", () => {
  const a = analyzeFeedback(runs);
  assert.ok(a.suggestions.some((s) => /scored 7 or more but you marked them bad/.test(s) && /constraints/.test(s)));
  assert.ok(a.suggestions.some((s) => /too strict/.test(s)));
});

test("empty input", () => {
  const a = analyzeFeedback([]);
  assert.equal(a.ratedRuns, 0);
  assert.equal(a.perVerdict.good.avgFinalScore, null);
});

function cli(lines, args = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reprompt-ins-"));
  const file = path.join(dir, "log.jsonl");
  if (lines !== null) fs.writeFileSync(file, `${lines.join("\n")}\n`);
  return spawnSync(process.execPath, [CLI, ...args], { env: { ...process.env, REPROMPT_LOG_PATH: file }, encoding: "utf8" });
}

test("CLI: missing or empty log", () => {
  assert.match(cli(null).stdout, /No feedback saved yet/);
  assert.match(cli([]).stdout, /No feedback saved yet/);
});

test("CLI: log without feedback", () => {
  const r = cli([JSON.stringify({ type: "start", runId: "x", prompt: "p", scoreBefore: 1 })]);
  assert.match(r.stdout, /No feedback saved yet. Use reprompt-log.js --feedback/);
});

test("CLI: malformed lines ignored, --json parses", () => {
  const lines = [
    "not json {",
    JSON.stringify({ type: "start", runId: "x", prompt: "p", scoreBefore: 2 }),
    JSON.stringify({ type: "end", runId: "x", scoreAfter: 8, rounds: 1, dimensionsAfter: { clarity: 9 } }),
    "{broken",
    JSON.stringify({ type: "feedback", runId: "x", verdict: "bad", note: "nope" }),
  ];
  const j = JSON.parse(cli(lines, ["--json"]).stdout);
  assert.equal(j.ratedRuns, 1);
  assert.equal(j.disagreements.badButHighScore[0].runId, "x");
  assert.match(cli(lines).stdout, /Marked bad but scored 7 or more/);
});
