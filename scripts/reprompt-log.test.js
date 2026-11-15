"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { logStart, logEnd, readEvents, joinRuns, formatRuns, logPath } = require("./reprompt-log");

function tmpEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reprompt-log-"));
  return { ...process.env, REPROMPT_LOG: "1", REPROMPT_LOG_PATH: path.join(dir, "log.jsonl") };
}

test("start and end events join into one run with both prompts and scores", () => {
  const env = tmpEnv();
  logStart("abc12345", "fix the bug", env);
  logEnd("abc12345", { rounds: 2, skipped: false, technique: "zero-shot", examples: "none" }, "## Task\nFix the bug in src/app.js.\n- Must not change the API.", env);

  const [run] = joinRuns(readEvents(env));
  assert.equal(run.prompt, "fix the bug");
  assert.match(run.finalPrompt, /Fix the bug in src\/app\.js/);
  assert.ok(run.scoreAfter > run.scoreBefore);
  assert.equal(run.technique, "zero-shot");
  assert.match(formatRuns([run]), /^Prompt 1: fix the bug/);
});

test("logging is off when REPROMPT_LOG=0", () => {
  const env = { ...tmpEnv(), REPROMPT_LOG: "0" };
  logStart("off00000", "anything", env);
  assert.equal(fs.existsSync(logPath(env)), false);
});

test("hook records the original prompt and passes the run id to the model", () => {
  const env = tmpEnv();
  const hook = path.join(__dirname, "reprompt-hook.js");
  const res = spawnSync(process.execPath, [hook], {
    input: JSON.stringify({ prompt: "/reprompt write a cover letter" }),
    encoding: "utf8",
    env,
  });
  const out = JSON.parse(res.stdout);
  const runId = /Run id for the log: (\w+)/.exec(out.hookSpecificOutput.additionalContext)[1];
  const events = readEvents(env);
  assert.equal(events.length, 1);
  assert.equal(events[0].runId, runId);
  assert.equal(events[0].prompt, "write a cover letter");
});

test("CLI --end logs the final prompt from stdin and --show prints it", () => {
  const env = tmpEnv();
  const cli = path.join(__dirname, "reprompt-log.js");
  spawnSync(process.execPath, [cli, "--end", "--run", "r1", "--rounds", "1", "--skipped", "yes", "--technique", "few-shot", "--examples", "approved"], {
    input: "## Task\nClassify tickets.\n",
    env,
  });
  const shown = spawnSync(process.execPath, [cli, "--show"], { encoding: "utf8", env }).stdout;
  assert.match(shown, /Technique: few-shot/);
  assert.match(shown, /Skipped: true/);
  assert.match(shown, /Classify tickets\./);
});

test("an unwritable log path never throws or blocks the hook", () => {
  const env = { ...tmpEnv(), REPROMPT_LOG_PATH: "/dev/null/nope/log.jsonl" };
  const hook = path.join(__dirname, "reprompt-hook.js");
  const res = spawnSync(process.execPath, [hook], { input: JSON.stringify({ prompt: "/reprompt fix it" }), encoding: "utf8", env });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /RE-PROMPT PROTOCOL START/);
});
