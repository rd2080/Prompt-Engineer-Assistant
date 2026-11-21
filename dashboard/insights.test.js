"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

// Run only the pure block of the page (parseLog and computeInsights), no DOM.
const html = fs.readFileSync(path.join(__dirname, "reprompt-dashboard.html"), "utf8");
const block = html.slice(html.indexOf("// INSIGHTS-START"), html.indexOf("// INSIGHTS-END"));
assert.ok(block.length > 200, "insights block markers must exist in the page");
const ctx = {};
vm.createContext(ctx);
vm.runInContext(`${block}\nthis.parseLog = parseLog; this.computeInsights = computeInsights;`, ctx);
const parseLog = (t) => JSON.parse(JSON.stringify(ctx.parseLog(t)));
const computeInsights = (r) => JSON.parse(JSON.stringify(ctx.computeInsights(r)));

const dims = (c, s, st, co, v, d) => ({ clarity: c, specificity: s, structure: st, constraints: co, verifiability: v, decomposition: d });

function run(id, ts, before, after, extra = {}) {
  return { runId: id, ts, scoreBefore: before, scoreAfter: after, finished: after !== undefined, skipped: false, technique: "zero-shot", ...extra };
}

test("empty input gives empty insights, not an error", () => {
  const ins = computeInsights([]);
  assert.deepEqual(ins.dimensions, []);
  assert.equal(ins.skip.pct, null);
  assert.equal(ins.gain.avg, null);
  assert.deepEqual(ins.techniques, []);
  assert.doesNotThrow(() => computeInsights(undefined));
});

test("weakest dimensions are sorted lowest first and count how often each was weakest", () => {
  const runs = [
    run("a", "2026-11-01", 2, 7, { dimensions: dims(5, 2, 0, 0, 0, 5), weakest: ["constraints", "structure"] }),
    run("b", "2026-11-02", 2, 7, { dimensions: dims(5, 2, 0, 0, 0, 5), weakest: ["constraints", "structure"] }),
    run("c", "2026-11-03", 3, 8, { dimensions: dims(6, 4, 4, 2, 0, 5), weakest: ["verifiability"] }),
    run("d", "2026-11-04", 3, 8, { dimensions: dims(6, 4, 6, 4, 0, 5), weakest: ["verifiability"] }),
  ];
  const { dimensions, dimensionRuns } = computeInsights(runs);
  assert.equal(dimensionRuns, 4);
  assert.equal(dimensions[0].name, "verifiability");
  assert.equal(dimensions[0].avg, 0);
  assert.equal(dimensions[0].weakestCount, 2);
  const constraints = dimensions.find((d) => d.name === "constraints");
  assert.equal(constraints.weakestCount, 2);
  // older half (a, b) vs newer half (c, d): constraints went 0 -> 3
  assert.equal(constraints.early, 0);
  assert.equal(constraints.late, 3);
  assert.equal(constraints.change, 3);
});

test("runs without saved dimensions are ignored for dimension insights", () => {
  const ins = computeInsights([run("a", "2026-11-01", 2, 7, { dimensions: {} }), run("b", "2026-11-02", 2, 7)]);
  assert.deepEqual(ins.dimensions, []);
  assert.equal(ins.gain.runs.length, 2);
});

test("skip rate counts finished runs only", () => {
  const runs = [
    run("a", "1", 2, 7, { skipped: true }),
    run("b", "2", 2, 7),
    run("c", "3", 2, 7),
    run("d", "4", 2, 7),
    { runId: "open", ts: "5", scoreBefore: 2, finished: false },
  ];
  const { skip } = computeInsights(runs);
  assert.deepEqual(skip, { count: 1, total: 4, pct: 25 });
});

test("technique mix lists counts, shares and the average gain for each technique", () => {
  const runs = [
    run("a", "1", 2, 8, { technique: "zero-shot" }),
    run("b", "2", 2, 6, { technique: "zero-shot" }),
    run("c", "3", 3, 8, { technique: "few-shot" }),
    run("d", "4", 1, 8, { technique: "few-shot" }),
    run("e", "5", 4, 8, { technique: "few-shot" }),
  ];
  const { techniques } = computeInsights(runs);
  assert.equal(techniques[0].technique, "few-shot");
  assert.equal(techniques[0].count, 3);
  assert.equal(techniques[0].pct, 60);
  assert.equal(techniques[0].avgGain, 5.3);
  assert.equal(techniques[1].technique, "zero-shot");
  assert.equal(techniques[1].avgGain, 5);
});

test("score gain per run, average, improved count and best run", () => {
  const { gain } = computeInsights([run("a", "1", 2, 7), run("b", "2", 5, 4.5), run("c", "3", 1, 8)]);
  assert.deepEqual(gain.runs.map((g) => g.gain), [5, -0.5, 7]);
  assert.equal(gain.avg, 3.8);
  assert.equal(gain.improved, 2);
  assert.equal(gain.best.runId, "c");
});

test("the bundled sample log produces all four insights", () => {
  const text = fs.readFileSync(path.join(__dirname, "sample-log.jsonl"), "utf8");
  const runs = parseLog(text);
  assert.ok(runs.length >= 8);
  const ins = computeInsights(runs);
  assert.equal(ins.dimensions.length, 6, "weakest dimensions");
  assert.ok(ins.dimensions.every((d) => d.change !== null), "trend between older and newer runs");
  assert.ok(ins.skip.total > 0 && ins.skip.pct > 0, "skip rate");
  assert.ok(ins.techniques.length >= 3, "technique mix");
  assert.ok(ins.gain.runs.length >= 5 && ins.gain.avg > 0, "gain per run");
});

test("the page embeds the same sample data as sample-log.jsonl", () => {
  const text = fs.readFileSync(path.join(__dirname, "sample-log.jsonl"), "utf8");
  const m = /var SAMPLE = (".*");\n/.exec(html);
  assert.ok(m, "SAMPLE variable present");
  assert.equal(JSON.parse(m[1]), text);
});

test("the page has an element for each insight", () => {
  for (const id of ["ins-dims", "ins-tech", "ins-skip", "ins-gain", "t-gain"]) assert.match(html, new RegExp(`id="${id}"`));
});

test("gate result, checklist coverage and verdicts are read from the log", () => {
  const log = [
    { type: "start", runId: "q1", ts: "2026-11-17T01:00:00Z", scoreBefore: 2 },
    { type: "before-use", runId: "q1", coverage: [{ item: "goal", status: "covered" }, { item: "audience", status: "assumed" }] },
    { type: "end", runId: "q1", ts: "2026-11-17T01:01:00Z", scoreAfter: 8, gateGoodAfter: true, gateBlockersAfter: [] },
    { type: "feedback", runId: "q1", verdict: "bad", note: "too many assumptions" },
    { type: "start", runId: "q2", ts: "2026-11-17T02:00:00Z", scoreBefore: 2 },
    { type: "end", runId: "q2", ts: "2026-11-17T02:01:00Z", scoreAfter: 7.3, gateGoodAfter: false, gateBlockersAfter: ["specificity 1/10 is under 5"] },
  ].map((e) => JSON.stringify(e)).join("\n");
  const runs = parseLog(log);
  const q = computeInsights(runs).quality;
  assert.deepEqual(q.gate, { total: 2, passed: 1 });
  assert.deepEqual(q.verdicts, { good: 0, ok: 0, bad: 1 });
  assert.deepEqual(q.coverage, { covered: 1, assumed: 1, runs: 1 });
});

test("an unfinished run is provisional and stays out of skip and technique stats", () => {
  const log = [
    JSON.stringify({ type: "start", runId: "fin", ts: "2026-11-01T10:00:00Z", prompt: "a", scoreBefore: 2, dimensions: dims(3, 1, 0, 0, 0, 5) }),
    JSON.stringify({ type: "end", runId: "fin", ts: "2026-11-01T10:01:00Z", rounds: 2, skipped: false, technique: "zero-shot", finalPrompt: "x", scoreAfter: 7 }),
    JSON.stringify({ type: "start", runId: "open", ts: "2026-11-02T10:00:00Z", prompt: "b", scoreBefore: 1, dimensions: dims(1, 1, 0, 0, 0, 5) }),
    JSON.stringify({ type: "latest-prompt", runId: "open", ts: "2026-11-02T10:02:00Z", prompt: "b final", score: 6, status: "open" }),
  ].join("\n");
  const runs = parseLog(log);
  const open = runs.find((r) => r.runId === "open");
  assert.equal(open.provisional, true, "a run with no end event is provisional");
  const ins = computeInsights(runs);
  assert.equal(ins.skip.total, 1, "only the settled run counts toward the skip rate");
  assert.ok(!ins.techniques.some((t) => t.technique === "unknown"), "no 'unknown' technique bucket from an open run");
});

test("token usage from turn events is summed per run, with cache tokens kept apart", () => {
  const log = [
    JSON.stringify({ type: "start", runId: "t1", ts: "2026-11-03T10:00:00Z", prompt: "p", scoreBefore: 2, dimensions: dims(3, 1, 0, 0, 0, 5) }),
    JSON.stringify({ type: "turn", runId: "t1", role: "assistant", usage: { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 900, cache_creation_input_tokens: 50 } }),
    JSON.stringify({ type: "turn", runId: "t1", role: "assistant", usage: { input_tokens: 20, output_tokens: 10 } }),
    JSON.stringify({ type: "end", runId: "t1", ts: "2026-11-03T10:01:00Z", rounds: 1, skipped: false, technique: "zero-shot", finalPrompt: "x", scoreAfter: 7 }),
  ].join("\n");
  const run = parseLog(log).find((r) => r.runId === "t1");
  assert.deepEqual(run.tokens, { input: 120, output: 50, cacheRead: 900, cacheWrite: 50 });
});
