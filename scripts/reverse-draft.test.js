"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { draftFromOutput, readSource, parseFrom } = require("./reverse-draft");
const { buildOutput } = require("./reprompt-hook");
const { evaluate } = require("./reprompt-score");

const SAMPLE = [
  "## Summary",
  "The API returns 3 endpoints.",
  "",
  "- GET /users returns a list",
  "- POST /users creates a user",
  "",
  "| Method | Path |",
  "|---|---|",
  "| GET | /users |",
].join("\n");

test("parseFrom recognises --from and nothing else", () => {
  assert.deepEqual(parseFrom("--from out.md"), { arg: "out.md" });
  assert.deepEqual(parseFrom("--from"), { arg: "" });
  assert.equal(parseFrom("fix the bug"), null);
  assert.equal(parseFrom("--fromage x"), null);
});

test("an example output becomes a plain-section draft that scores 7 or higher", () => {
  const out = draftFromOutput(SAMPLE);
  assert.ok(!out.error);
  for (const h of ["## Role", "## Task", "## Why this matters", "## Rules", "## Output format", "## How to check it works"]) {
    assert.ok(out.draft.includes(h), h);
  }
  assert.doesNotMatch(out.draft, /<[a-z_]+>|\{[a-z ]+\}/i, "no XML tags or placeholders");
  assert.ok(evaluate(out.draft).overall >= 7, `score ${evaluate(out.draft).overall}`);
  assert.equal(out.taskType, "api spec");
});

test("empty example is an error", () => {
  assert.ok(draftFromOutput("   ").error);
});

test("readSource reads a file, accepts pasted text, and reports a missing file", () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rev-")), "out.md");
  fs.writeFileSync(f, SAMPLE);
  assert.equal(readSource(f).text, SAMPLE);
  assert.equal(readSource(`"${f}"`).source, f);
  assert.equal(readSource("## Title\nsome pasted text").source, "pasted text");
  assert.match(readSource("/no/such/file.md").error, /Could not read/);
  assert.match(readSource("").error, /Nothing came after/);
  assert.equal(readSource("x".repeat(30000)).truncated, true);
});

test("hook builds reverse mode context from a file, with the draft and the rules", () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rev-")), "out.md");
  fs.writeFileSync(f, SAMPLE);
  const out = buildOutput(`/reprompt --from ${f}`, {}, "run12345");
  assert.match(out.systemMessage, /Reverse mode/);
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.match(ctx, /REVERSE MODE/);
  assert.match(ctx, /## Task/);
  assert.match(ctx, /one-shot or few-shot/);
  assert.match(ctx, /Run id for the log: run12345/);
});

test("hook tells Claude when the file is missing or nothing was given", () => {
  assert.match(buildOutput("/reprompt --from /no/such/file.md", {}).hookSpecificOutput.additionalContext, /Could not read/);
  assert.match(buildOutput("/reprompt --from", {}).hookSpecificOutput.additionalContext, /Nothing came after/);
});

test("ordinary requests are unchanged by reverse mode", () => {
  assert.match(buildOutput("/reprompt fix the bug", {}).systemMessage, /Prompt score/);
});
