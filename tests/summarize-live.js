#!/usr/bin/env node
"use strict";
// Combines the summary.json files written by `live-model-check.js --sample` shards.
// Usage: node tests/summarize-live.js <results-root>   (layout: <root>/<model>/shard-<k>/summary.json)
const fs = require("node:fs");
const path = require("node:path");

const root = process.argv[2];
if (!root) { console.error("usage: node tests/summarize-live.js <results-root>"); process.exit(2); }
const lines = ["# Live sample results", ""];
for (const model of fs.readdirSync(root).filter((d) => fs.statSync(path.join(root, d)).isDirectory()).sort()) {
  let cases = 0;
  const failed = [];
  const byCheck = {};
  const byMode = {};
  let shards = 0;
  for (const shard of fs.readdirSync(path.join(root, model))) {
    const file = path.join(root, model, shard, "summary.json");
    if (!fs.existsSync(file)) continue;
    shards++;
    const s = JSON.parse(fs.readFileSync(file, "utf8"));
    cases += s.cases;
    failed.push(...s.failedCases);
    for (const [k, v] of Object.entries(s.checkFailures)) byCheck[k] = (byCheck[k] || 0) + v;
    for (const f of s.failedCases) byMode[f.mode] = (byMode[f.mode] || 0) + 1;
  }
  lines.push(`## ${model}`, "", `${cases - failed.length}/${cases} cases passed every check (${shards} shards finished).`, "");
  if (Object.keys(byCheck).length) {
    lines.push("Checks that failed, by count:");
    for (const [k, v] of Object.entries(byCheck).sort((a, b) => b[1] - a[1])) lines.push(`- ${v} x ${k}`);
    lines.push("", "Failed cases: " + failed.map((f) => `${f.id} (${f.mode})`).join(", "), "");
  }
}
console.log(lines.join("\n"));
