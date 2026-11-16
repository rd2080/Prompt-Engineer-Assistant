#!/usr/bin/env node
"use strict";

// Compares the user's feedback verdicts with the script's final scores.
//   node reprompt-insights.js [--json]
// Env: REPROMPT_LOG_PATH (same log file as reprompt-log.js)

const { readEvents, joinRuns } = require("./reprompt-log");

const VERDICTS = ["good", "ok", "bad"];
const THRESHOLD = 7;

const round1 = (n) => Math.round(n * 10) / 10;
const avg = (xs) => (xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

function latestFeedback(run) {
  const list = (run.feedback || []).filter((f) => VERDICTS.includes(f.verdict));
  return list.length ? list[list.length - 1] : null;
}

// Average per dimension over the runs, then the highest or lowest one.
function extremeDimension(runs, which) {
  const sums = {};
  for (const r of runs) {
    for (const [dim, v] of Object.entries(r.dimensionsAfter || {})) {
      if (typeof v === "number") (sums[dim] = sums[dim] || []).push(v);
    }
  }
  const entries = Object.entries(sums).map(([d, xs]) => [d, xs.reduce((a, b) => a + b, 0) / xs.length]);
  if (!entries.length) return null;
  entries.sort((a, b) => (which === "highest" ? b[1] - a[1] : a[1] - b[1]));
  return entries[0][0];
}

// Pure: takes joined runs, returns the report data.
function analyzeFeedback(runs) {
  const all = Array.isArray(runs) ? runs : [];
  const rated = [];
  for (const run of all) {
    const fb = latestFeedback(run);
    if (fb && typeof run.scoreAfter === "number") rated.push({ run, verdict: fb.verdict, note: fb.note || "", score: run.scoreAfter });
  }
  const perVerdict = {};
  for (const v of VERDICTS) {
    const items = rated.filter((r) => r.verdict === v);
    perVerdict[v] = {
      count: items.length,
      avgFinalScore: avg(items.map((r) => r.score)),
      avgScoreGain: avg(items.filter((r) => typeof r.run.scoreBefore === "number").map((r) => r.score - r.run.scoreBefore)),
      avgRounds: avg(items.filter((r) => typeof r.run.rounds === "number").map((r) => r.run.rounds)),
    };
  }
  const mk = (r) => ({ runId: r.run.runId, score: r.score, verdict: r.verdict, note: r.note });
  const goodLow = rated.filter((r) => r.verdict === "good" && r.score < THRESHOLD);
  const badHigh = rated.filter((r) => r.verdict === "bad" && r.score >= THRESHOLD);
  const suggestions = [];
  if (badHigh.length) {
    const dim = extremeDimension(badHigh.map((r) => r.run), "highest");
    suggestions.push(`${badHigh.length} run(s) scored ${THRESHOLD} or more but you marked them bad: the scorer may be too generous${dim ? ` on ${dim}, which was highest in those runs` : ""}.`);
  }
  if (goodLow.length) {
    const dim = extremeDimension(goodLow.map((r) => r.run), "lowest");
    suggestions.push(`${goodLow.length} run(s) scored under ${THRESHOLD} but you marked them good: the scorer may be too strict${dim ? ` on ${dim}, which was lowest in those runs` : ""}.`);
  }
  if (perVerdict.bad.count && perVerdict.bad.avgRounds === 0) {
    suggestions.push("Runs you marked bad had no question rounds: asking at least one round may help.");
  }
  if (perVerdict.good.avgScoreGain !== null && perVerdict.bad.avgScoreGain !== null && perVerdict.bad.avgScoreGain > perVerdict.good.avgScoreGain) {
    suggestions.push("Bad runs gained more score than good runs: score gain alone is not predicting your verdict.");
  }
  const covered = { covered: 0, assumed: 0 };
  const assumedBy = {};
  for (const run of all) {
    for (const c of (run.beforeUse && run.beforeUse.coverage) || []) {
      if (c.status in covered) covered[c.status]++;
      if (c.status === "assumed") assumedBy[c.item] = (assumedBy[c.item] || 0) + 1;
    }
  }
  const coverage = { ...covered, assumedByItem: assumedBy };
  const badAssumed = rated.filter((r) => r.verdict === "bad" && ((r.run.beforeUse && r.run.beforeUse.coverage) || []).some((c) => c.status === "assumed"));
  if (badAssumed.length) suggestions.push(`${badAssumed.length} run(s) you marked bad had checklist items filled by assumption: those gaps may be the cause.`);
  if (rated.length && !suggestions.length) suggestions.push("Your verdicts agree with the script score so far. Keep saving feedback to confirm.");
  return {
    coverage,
    ratedRuns: rated.length,
    totalRuns: all.length,
    perVerdict,
    disagreements: { goodButLowScore: goodLow.map(mk), badButHighScore: badHigh.map(mk) },
    suggestions,
  };
}

function formatReport(a) {
  if (!a.ratedRuns) return 'No feedback saved yet. Use reprompt-log.js --feedback --run <id|last> --verdict good|ok|bad --note "..."';
  const out = [`Feedback on ${a.ratedRuns} of ${a.totalRuns} run(s):`];
  if (a.coverage && a.coverage.covered + a.coverage.assumed) out.push(`  checklist items: ${a.coverage.covered} covered, ${a.coverage.assumed} assumed`);
  for (const v of VERDICTS) {
    const p = a.perVerdict[v];
    if (!p.count) continue;
    const n = (x) => (x === null ? "n/a" : x);
    out.push(`  ${v}: ${p.count} run(s), avg final score ${n(p.avgFinalScore)}, avg gain ${n(p.avgScoreGain)}, avg rounds ${n(p.avgRounds)}`);
  }
  const lines = (title, list) => {
    if (!list.length) return;
    out.push(title);
    for (const d of list) out.push(`  ${d.runId}: score ${d.score}, ${d.verdict}${d.note ? ` - ${d.note}` : ""}`);
  };
  lines(`Marked good but scored under ${THRESHOLD}:`, a.disagreements.goodButLowScore);
  lines(`Marked bad but scored ${THRESHOLD} or more:`, a.disagreements.badButHighScore);
  if (a.suggestions.length) {
    out.push("Suggestions:");
    for (const s of a.suggestions) out.push(`  - ${s}`);
  }
  return out.join("\n");
}

module.exports = { analyzeFeedback, formatReport };

if (require.main === module) {
  const a = analyzeFeedback(joinRuns(readEvents()));
  process.stdout.write(process.argv.includes("--json") ? `${JSON.stringify(a, null, 2)}\n` : `${formatReport(a)}\n`);
}
