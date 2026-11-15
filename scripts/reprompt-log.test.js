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

test("round and before-use events are kept, drafts are scored, and runs join them", () => {
  const env = tmpEnv();
  const cli = path.join(__dirname, "reprompt-log.js");
  logStart("r2", "make a site", env, { sessionId: "s1", transcriptPath: "/t.jsonl" });
  spawnSync(process.execPath, [cli, "--event", "round", "--run", "r2"], {
    input: JSON.stringify({ round: 1, questions: [{ question: "Which stack?", options: ["HTML", "React"] }], answers: ["HTML"], draft: "## Task\nBuild a one-page site.\n- Must work on a phone." }),
    env,
  });
  spawnSync(process.execPath, [cli, "--event", "before-use", "--run", "r2"], {
    input: JSON.stringify({ examplesStatus: "Not needed (zero-shot)", assumptions: [], stillWeak: ["constraints"] }),
    env,
  });
  logEnd("r2", { rounds: 1, skipped: false, technique: "zero-shot", techniqueReason: "common task", examples: "none" }, "## Task\nBuild a one-page site.", env);

  const [run] = joinRuns(readEvents(env));
  assert.equal(run.sessionId, "s1");
  assert.equal(run.transcriptPath, "/t.jsonl");
  assert.ok(Array.isArray(run.weakest) && run.weakest.length > 0);
  assert.equal(run.roundDetails.length, 1);
  assert.equal(run.roundDetails[0].answers[0], "HTML");
  assert.equal(typeof run.roundDetails[0].draftScore, "number");
  assert.deepEqual(run.beforeUse.stillWeak, ["constraints"]);
  assert.equal(run.techniqueReason, "common task");
  assert.equal(typeof run.durationMs, "number");
  assert.ok(run.dimensionsAfter);
  assert.match(formatRuns([run]), /Round 1: draft score/);
});

test("non-JSON event text is kept instead of lost", () => {
  const env = tmpEnv();
  const cli = path.join(__dirname, "reprompt-log.js");
  spawnSync(process.execPath, [cli, "--event", "note", "--run", "r3"], { input: "plain words", env });
  assert.equal(readEvents(env)[0].text, "plain words");
});

test("hook also records session, folder and transcript path", () => {
  const env = tmpEnv();
  const hook = path.join(__dirname, "reprompt-hook.js");
  spawnSync(process.execPath, [hook], {
    input: JSON.stringify({ prompt: "/reprompt fix it", session_id: "sess9", cwd: "/p", transcript_path: "/x/y.jsonl" }),
    encoding: "utf8",
    env,
  });
  const [start] = readEvents(env);
  assert.equal(start.sessionId, "sess9");
  assert.equal(start.cwd, "/p");
  assert.equal(start.transcriptPath, "/x/y.jsonl");
  assert.equal(start.command, "/reprompt");
});
