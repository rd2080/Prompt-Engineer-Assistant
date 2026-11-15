#!/usr/bin/env node
// Prompt scorer used by /reprompt.
//
// Scores a prompt out of 10 on six weighted dimensions using plain text
// heuristics (no model involved), so the same text always gets the same score.
// Derived from the scorer in RePrompter by Aytunc Yildizli (MIT).

"use strict";

const WEIGHTS = {
  clarity: 0.2,
  specificity: 0.2,
  structure: 0.15,
  constraints: 0.15,
  verifiability: 0.15,
  decomposition: 0.15,
};

const TASK_VERBS = [
  "build",
  "create",
  "add",
  "fix",
  "implement",
  "refactor",
  "migrate",
  "write",
  "make",
  "update",
  "improve",
  "optimize",
  "deploy",
  "integrate",
  "convert",
  "design",
  "set up",
  "setup",
  "debug",
  "investigate",
  "audit",
  "review",
  "ekle",
  "yap",
  "kur",
  "yaz",
  "oluştur",
  "düzelt",
  "güncelle",
  "geliştir",
  "incele",
  "araştır",
  "değiştir",
  "kaldır",
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
}

const TASK_VERB_PATTERN = new RegExp(
  `(?:^|[^\\p{L}])(?:${TASK_VERBS.map(escapeRegExp).join("|")})(?=[^\\p{L}]|$)`,
  "iu"
);
const VAGUENESS_PATTERN = new RegExp(
  `(?:^|[^\\p{L}])(?:${[
    "maybe",
    "somehow",
    "stuff",
    "etc",
    "idk",
    "whatever",
    "uhh",
    "or something",
    "belki",
    "falan",
    "filan",
    "herhalde",
    "bilmem",
    "bir şeyler",
  ]
    .map(escapeRegExp)
    .join("|")})(?=[^\\p{L}]|$)`,
  "giu"
);

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function normalizedText(value) {
  return String(value || "");
}

function lowerText(value) {
  return normalizedText(value).toLowerCase();
}

function countMatches(text, pattern) {
  const matches = normalizedText(text).match(pattern);
  return matches ? matches.length : 0;
}

function wordCount(text) {
  return (normalizedText(text).trim().match(/\S+/g) || []).length;
}

function hasTaskVerb(text) {
  return TASK_VERB_PATTERN.test(text);
}

function scoreClarity(text) {
  const value = normalizedText(text).trim();
  const lower = lowerText(value);
  const length = value.length;
  const vagueHits = countMatches(lower, VAGUENESS_PATTERN);

  let score = 1;
  if (length >= 40) score += 2;
  if (length >= 100) score += 2;
  if (length >= 240) score += 1;
  if (hasTaskVerb(value)) score += 2;
  score -= vagueHits * 2;

  return clamp(score, 0, 10);
}

function scoreSpecificity(text) {
  const value = normalizedText(text);
  const pathLike = countMatches(value, /\b(?:\.{0,2}\/)?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\b/g);
  const dotted = countMatches(value, /\b[A-Za-z0-9_-]+\.[A-Za-z0-9_.-]+\b/g);
  const numbers = countMatches(value, /\b\d+(?:\.\d+)?%?\b/g);
  const quoted = countMatches(value, /"[^"]+"|'[^']+'|`[^`]+`/g);
  const identifiers = countMatches(value, /\b(?:[A-Z]{2,}|[A-Z][a-z]+[A-Z][A-Za-z0-9]*)\b/g);

  let score = 1;
  score += Math.min(pathLike + dotted, 3) * 2;
  score += Math.min(numbers, 2);
  score += Math.min(quoted, 2);
  score += Math.min(identifiers, 3);

  return clamp(score, 0, 10);
}

function scoreStructure(text) {
  const value = normalizedText(text);
  const lines = value.split(/\r?\n/).filter((line) => line.trim());
  const bullets = countMatches(value, /^\s*[-*]\s+/gm);
  const numbered = countMatches(value, /^\s*\d+\.\s+/gm);
  const headings = countMatches(value, /^\s{0,3}#{1,6}\s+/gm);
  const xmlTags = countMatches(value, /<\/?[a-z][a-z0-9_-]*>/gi);

  const sentences = countMatches(value, /[.!?](?:\s|$)/g);

  let score = 0;
  if (sentences >= 3) score += 2;
  if (sentences >= 5) score += 1;
  if (lines.length >= 2) score += 2;
  if (lines.length >= 6) score += 2;
  score += Math.min(bullets + numbered, 4);
  score += Math.min(headings, 2);
  score += Math.min(xmlTags, 2);

  return clamp(score, 0, 10);
}

function scoreConstraints(text) {
  const lower = lowerText(text);
  const hits = countMatches(
    lower,
    /\b(?:must|only|never|don't|do not|without breaking|no more than|limit|preserve|exactly|at most|at least|under \d+|avoid|without|should not|shouldn't|return only|return exactly|one per line|no extra text|round to)\b/g
  );
  if (hits === 0) return 0;
  return clamp(2 + hits * 2, 0, 10);
}

function scoreVerifiability(text) {
  const lower = lowerText(text);
  const hits = countMatches(
    lower,
    /\b(?:test|tests|verify|passes|criteria|expect|assert|coverage|should return|checks?|matches|traced|can be found|confirm|ensure|must pass|should pass)\b/g
  );
  if (hits === 0) return 0;
  return clamp(1 + hits * 2, 0, 10);
}

function scoreDecomposition(text) {
  const value = normalizedText(text);
  const words = wordCount(value);
  if (words > 0 && words < 25) return 5;

  const lower = lowerText(value);
  const markers = countMatches(
    lower,
    /\b(?:then|after that|first|second|third|finally|next)\b|^\s*\d+\.\s+/gm
  );

  let score = 1;
  score += Math.min(markers, 5) * 2;
  if (countMatches(value, /^\s*[-*]\s+/gm) >= 3) score += 2;

  return clamp(score, 0, 10);
}

function scorePrompt(text) {
  const dimensions = {
    clarity: scoreClarity(text),
    specificity: scoreSpecificity(text),
    structure: scoreStructure(text),
    constraints: scoreConstraints(text),
    verifiability: scoreVerifiability(text),
    decomposition: scoreDecomposition(text),
  };
  const overall = Number(
    Object.entries(WEIGHTS)
      .reduce((total, [key, weight]) => total + dimensions[key] * weight, 0)
      .toFixed(1)
  );
  const weakest = Object.entries(dimensions)
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .slice(0, 2)
    .map(([key]) => key);

  return { dimensions, overall, weakest };
}

module.exports = {
  WEIGHTS,
  scorePrompt,
  scoreClarity,
  scoreSpecificity,
  scoreStructure,
  scoreConstraints,
  scoreVerifiability,
  scoreDecomposition,
};

if (require.main === module) {
  process.stdout.write(`${JSON.stringify(scorePrompt(process.argv[2] || ""), null, 2)}\n`);
}
