"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { needsExamples, looksLikeFewShot, validateExampleResult, rankExamples, exampleContextLine } = require("./example-search");

const good = (over = {}) => ({ company: "Acme", link: "https://acme.example/app", type: "screenshots", fit: 8, ...over });

test("examples are searched only for one-shot and few-shot", () => {
  assert.equal(needsExamples("few-shot"), true);
  assert.equal(needsExamples("one-shot"), true);
  assert.equal(needsExamples("zero-shot"), false);
  assert.equal(needsExamples(undefined), false);
});

test("few-shot signal words trigger the search line", () => {
  assert.equal(looksLikeFewShot("classify each food entry as healthy or not"), true);
  assert.equal(looksLikeFewShot("build a portfolio website"), false);
  assert.match(exampleContextLine("extract the calories from each meal"), /2-3 real companies/);
  assert.equal(exampleContextLine("build a portfolio website"), null);
});

test("a valid result of two or three linked suggestions passes", () => {
  assert.deepEqual(validateExampleResult([good(), good({ company: "Beta", link: "http://beta.example" })]), []);
  assert.deepEqual(validateExampleResult([good(), good(), good({ company: "Gamma" })]), []);
});

test("a suggestion without a link is rejected", () => {
  const errs = validateExampleResult([good({ link: "" }), good()]);
  assert.ok(errs.some((e) => /source link/.test(e)));
});

test("non-web links are rejected", () => {
  assert.ok(validateExampleResult([good({ link: "javascript:alert(1)" }), good()]).some((e) => /source link/.test(e)));
});

test("result size must be two or three", () => {
  assert.ok(validateExampleResult([good()]).some((e) => /need 2-3/.test(e)));
  assert.ok(validateExampleResult([good(), good(), good(), good()]).some((e) => /need 2-3/.test(e)));
});

test("fit score must be a number from 0 to 10", () => {
  assert.ok(validateExampleResult([good({ fit: 11 }), good()]).some((e) => /fit score/.test(e)));
  assert.ok(validateExampleResult([good({ fit: "high" }), good()]).some((e) => /fit score/.test(e)));
});

test("source type must be one of the allowed kinds", () => {
  assert.ok(validateExampleResult([good({ type: "tweet" }), good()]).some((e) => /type must be/.test(e)));
});

test("non-list input is rejected", () => {
  assert.deepEqual(validateExampleResult("nope"), ["result must be a list of suggestions"]);
});

test("ranking puts the best fit first and does not mutate input", () => {
  const input = [good({ company: "A", fit: 5 }), good({ company: "B", fit: 9 }), good({ company: "C", fit: 7 })];
  const ranked = rankExamples(input);
  assert.deepEqual(ranked.map((e) => e.company), ["B", "C", "A"]);
  assert.equal(input[0].company, "A");
});

test("CLI prints the ranked list for valid JSON on stdin", () => {
  const { spawnSync } = require("node:child_process");
  const path = require("node:path");
  const input = JSON.stringify([good({ company: "A", fit: 4 }), good({ company: "B", fit: 9 })]);
  const r = spawnSync(process.execPath, [path.join(__dirname, "example-search.js")], { input, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).map((e) => e.company), ["B", "A"]);
});

test("CLI exits 1 and names the problem for a suggestion with no link", () => {
  const { spawnSync } = require("node:child_process");
  const path = require("node:path");
  const input = JSON.stringify([good({ link: "" }), good()]);
  const r = spawnSync(process.execPath, [path.join(__dirname, "example-search.js")], { input, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /source link/);
});

test("CLI exits 1 on input that is not JSON", () => {
  const { spawnSync } = require("node:child_process");
  const path = require("node:path");
  const r = spawnSync(process.execPath, [path.join(__dirname, "example-search.js")], { input: "not json", encoding: "utf8" });
  assert.equal(r.status, 1);
});
