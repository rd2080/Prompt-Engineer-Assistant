"use strict";

// Guards the /reprompt protocol text in SKILL.md. The protocol is instructions
// to a model, so these tests pin the promises that were agreed with the user:
// script-only scores, a skip choice, example approval, and readable output.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const skill = fs.readFileSync(path.join(__dirname, "..", "SKILL.md"), "utf8");
const start = skill.indexOf("## /reprompt protocol");
const end = skill.indexOf("\n---\n", start);
const protocol = skill.slice(start, end);

test("protocol section is present and bounded", () => {
  assert.ok(start >= 0 && end > start);
});

test("scores come from the script, once, for the exact delivered text", () => {
  assert.match(protocol, /A script computes every score, never you/);
  assert.match(protocol, /One draft, one score/);
  assert.match(protocol, /Never edit after scoring/);
  assert.match(protocol, /byte-for-byte/);
});

test("the user can skip questions and assumptions are only made after a skip", () => {
  assert.match(protocol, /Skip the rest and use assumptions/);
  assert.match(protocol, /Assumptions I made because you skipped questions/);
  assert.match(protocol, /Assumptions are allowed only after a skip/);
});

test("there is no question limit", () => {
  assert.match(protocol, /There is no limit on questions/);
});

test("drafted examples need approval and their status is reported last", () => {
  assert.match(protocol, /Approve these examples\?/);
  assert.match(protocol, /Drafted by me and approved by you/);
  assert.match(protocol, /`Before you use this`, always last/);
  assert.match(protocol, /Technique: <zero-shot \| one-shot \| few-shot>/);
});

test("final prompt is written for humans: plain sections, one code block, no XML or ids", () => {
  assert.match(protocol, /No XML tags, no ids, no judge prompts/);
  assert.match(protocol, /single fenced code block/);
  for (const heading of ["## Role", "## Task", "## Rules", "## Output format", "## How to check it works"]) {
    assert.ok(protocol.includes(heading), heading);
  }
});

test("every run is logged with the original and final prompt", () => {
  assert.match(protocol, /\*\*Log the run, then reply\.\*\*/);
  assert.match(protocol, /Do not add any message after the reply/);
  assert.match(protocol, /reprompt-log\.js" --finish --run/);
  assert.match(protocol, /=== final prompt/);
  assert.match(protocol, /Run id for the log/);
});

test("log calls never contain braces with quotes and step 9 is one command", () => {
  // Claude Code blocks shell calls with braces next to quotes, and asks for
  // approval when several commands are chained, so the log step would fail.
  const blocks = [...protocol.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]).filter((b) => /reprompt-log\.js/.test(b));
  assert.ok(blocks.length >= 2);
  for (const b of blocks) {
    assert.doesNotMatch(b, /\{\s*"|"\s*\}/, "a log block contains JSON braces with quotes");
    assert.equal((b.match(/reprompt-log\.js/g) || []).length, 1, "a log block chains more than one command");
  }
});

test("a vague answer is not treated as a skip", () => {
  assert.match(protocol, /A short or vague answer such as "just make it good" is NOT a skip/);
});

test("technique step has the reference-material trigger and logs the decision", () => {
  const protocol = fs.readFileSync(path.join(__dirname, "..", "SKILL.md"), "utf8");
  assert.match(protocol, /Reference material, a fourth trigger/);
  assert.match(protocol, /Do not pick zero-shot for such a prompt/);
  assert.match(protocol, /considered: reference-material \| <yes\|no> \| <why>/);
  assert.match(protocol, /reprompt-log\.js" --event round --run/);
  assert.match(protocol, /examples-status:/);
});

test("the gate has floors and a coverage checklist that the score cannot override", () => {
  assert.match(protocol, /no dimension under 4 and specificity at least 5/);
  assert.match(protocol, /### The coverage checklist/);
  for (const item of ["Goal", "Audience or user", "Constraints", "Output format", "Success check", "Examples or reference"]) {
    assert.match(protocol, new RegExp(`\\*\\*${item}:\\*\\*`));
  }
  assert.match(protocol, /even when the script says `GOOD ENOUGH`/);
  assert.match(protocol, /coverage: <goal\|audience/);
});

test("the handoff asks for a verdict and logs it with the feedback command", () => {
  assert.match(protocol, /### The verdict/);
  assert.match(protocol, /"How was this prompt\?"/);
  assert.match(protocol, /reprompt-log\.js" --feedback --run <run id> --verdict <good\|ok\|bad> --note/);
  assert.match(protocol, /Never pick the verdict yourself/);
});

test("modes, the role rule and the reference flag are in the protocol", () => {
  for (const mode of ["Team mode", "Build mode", "Reference material flag"]) assert.match(protocol, new RegExp(`\\*\\*${mode}\\.\\*\\*`));
  assert.match(protocol, /A real role and a real reason/);
  assert.match(protocol, /Never invent a reason/);
});
