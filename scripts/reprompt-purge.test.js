"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { appendEvent, purgeRun } = require("./reprompt-log");

test("purge removes only the named run and keeps the rest", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rp-purge-"));
  const file = path.join(dir, "log.jsonl");
  const env = { REPROMPT_LOG_PATH: file, REPROMPT_LOG: "1" };
  appendEvent({ event: "start", runId: "keep-me", prompt: "a" }, env);
  appendEvent({ event: "start", runId: "drop-me", prompt: "b" }, env);
  appendEvent({ event: "end", runId: "drop-me" }, env);
  const removed = purgeRun("drop-me", env);
  assert.equal(removed, 2);
  const left = fs.readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(left.map((e) => e.runId), ["keep-me"]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("purge with an unknown run id removes nothing and does not fail", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rp-purge2-"));
  const env = { REPROMPT_LOG_PATH: path.join(dir, "log.jsonl"), REPROMPT_LOG: "1" };
  appendEvent({ event: "start", runId: "r1" }, env);
  assert.equal(purgeRun("nope", env), 0);
  assert.equal(purgeRun("", env), 0);
  assert.equal(purgeRun("r1", { REPROMPT_LOG_PATH: path.join(dir, "missing.jsonl") }), 0);
});

test("the README documents what is stored, the purge command and the controls", () => {
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
  assert.match(readme, /\*\*What is stored:\*\*/);
  assert.match(readme, /--purge <run id>/);
  assert.match(readme, /REPROMPT_LOG=0/);
  assert.match(readme, /not stored/);
});
