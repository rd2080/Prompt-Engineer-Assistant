"use strict";

// Few-shot example search. When the chosen technique is one-shot or few-shot,
// the model web-searches for 2-3 real companies or products that already solve
// the problem. Each suggestion must carry a link and a fit score, so the
// validator below rejects anything that has no source.

const MIN_ENTRIES = 2;
const MAX_ENTRIES = 3;
const SOURCE_TYPES = ["screenshots", "html-page", "reviews", "public-code", "docs", "pdf", "video"];

// Problem wording that usually needs labelled examples.
// Also catches requests that point at other products or sites as models ("similar to other
// portfolio websites", "inspired by", "study many portfolios"): those need examples too.
const FEW_SHOT_SIGNAL = /\b(classif\w*|categori[sz]\w*|label\w*|tag(ging)?|extract\w*|sentiment|few[- ]shot|one[- ]shot|example output|sample output|scor(e|ing) (each|every)|triage|route|detect\w*|similar to (?:[\w-]+ ){0,3}[\w-]+s\b|inspir(?:ed|ation)\w*|in the style of|study (?:many|other|their|the existing|existing)|like (?:the )?(?:home ?screen|home ?page|landing page|website|site|app|product)s?)\b/i;

function looksLikeFewShot(request) {
  return FEW_SHOT_SIGNAL.test(String(request || ""));
}

function isHttpUrl(value) {
  try {
    const u = new URL(String(value || ""));
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

// Returns a list of problems. An empty list means the result is usable.
function validateExampleResult(entries) {
  const errors = [];
  if (!Array.isArray(entries)) return ["result must be a list of suggestions"];
  if (entries.length < MIN_ENTRIES || entries.length > MAX_ENTRIES) {
    errors.push(`need ${MIN_ENTRIES}-${MAX_ENTRIES} suggestions, got ${entries.length}`);
  }
  entries.forEach((e, i) => {
    const n = i + 1;
    if (!e || typeof e.company !== "string" || !e.company.trim()) errors.push(`suggestion ${n}: missing company`);
    if (!isHttpUrl(e && e.link)) errors.push(`suggestion ${n}: missing or invalid source link`);
    if (!SOURCE_TYPES.includes(e && e.type)) errors.push(`suggestion ${n}: type must be one of ${SOURCE_TYPES.join(", ")}`);
    const fit = e && e.fit;
    if (typeof fit !== "number" || !Number.isFinite(fit) || fit < 0 || fit > 10) errors.push(`suggestion ${n}: fit score must be 0-10`);
  });
  return errors;
}

// Orders suggestions best fit first, keeping the input order for ties.
function rankExamples(entries) {
  return entries.slice().sort((a, b) => b.fit - a.fit);
}

function exampleContextLine(request) {
  if (!looksLikeFewShot(request)) return null;
  return `Example search (only if the chosen technique is one-shot or few-shot, protocol step 6b): web-search for ${MIN_ENTRIES}-${MAX_ENTRIES} real companies or products that already solve this problem. Each needs a company, a source link, a source type (${SOURCE_TYPES.join(", ")}) and a fit score 0-10. Then ask which source type to use as examples.`;
}

// CLI: the skill pipes the web-search results (a JSON list) in on stdin.
// Exit 0 with the best-fit list printed, or exit 1 with each problem listed.
function main() {
  let raw = "";
  try {
    raw = require("node:fs").readFileSync(0, "utf8");
  } catch {
    raw = "";
  }
  let entries;
  try {
    entries = JSON.parse(raw);
  } catch {
    process.stderr.write("example-search: input is not valid JSON\n");
    process.exit(1);
  }
  const errors = validateExampleResult(entries);
  if (errors.length) {
    process.stderr.write(errors.map((e) => `- ${e}`).join("\n") + "\n");
    process.exit(1);
  }
  process.stdout.write(JSON.stringify(rankExamples(entries), null, 2) + "\n");
}

if (require.main === module) main();

module.exports = { SOURCE_TYPES, looksLikeFewShot, validateExampleResult, rankExamples, exampleContextLine };
