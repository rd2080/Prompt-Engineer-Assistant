// Prints how well the scorer separates labelled good prompts from weak ones.
// Usage: node tests/measure-scorer.js [--rows]
"use strict";
const { scorePrompt } = require("../scripts/scorer");

function measure(rows) {
  const scored = rows.map((r) => ({ ...r, score: scorePrompt(r.prompt).overall }));
  const good = scored.filter((r) => r.label === "good");
  const weak = scored.filter((r) => r.label === "weak");
  let wins = 0;
  let ties = 0;
  for (const g of good) for (const w of weak) { if (g.score > w.score) wins++; else if (g.score === w.score) ties++; }
  const pairs = good.length * weak.length;
  const mean = (a) => a.reduce((t, r) => t + r.score, 0) / (a.length || 1);
  return {
    pairwiseAccuracy: (wins + ties / 2) / pairs,
    meanGood: mean(good),
    meanWeak: mean(weak),
    maxWeak: Math.max(...weak.map((r) => r.score)),
    minGood: Math.min(...good.map((r) => r.score)),
    scored,
  };
}

module.exports = { measure };

if (require.main === module) {
  for (const name of ["scorer-labeled-prompts", "scorer-holdout-prompts"]) {
    const m = measure(require(`./fixtures/${name}.json`));
    console.log(name, {
      pairwiseAccuracy: +m.pairwiseAccuracy.toFixed(3),
      meanGood: +m.meanGood.toFixed(2),
      meanWeak: +m.meanWeak.toFixed(2),
      minGood: m.minGood,
      maxWeak: m.maxWeak,
    });
    if (process.argv.includes("--rows")) for (const r of m.scored) console.log(r.label.padEnd(5), String(r.score).padStart(4), r.prompt.slice(0, 50).replace(/\n/g, " "));
  }
}
