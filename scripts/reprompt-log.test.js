"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { logStart, logEnd, readEvents, joinRuns, formatRuns, logPath, SCHEMA_VERSION } = require("./reprompt-log");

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

test("start records a rules hash, rounds record the score change, feedback attaches to the run", () => {
  const env = tmpEnv();
  const cli = path.join(__dirname, "reprompt-log.js");
  logStart("r4", "make a site", env);
  spawnSync(process.execPath, [cli, "--event", "round", "--run", "r4"], {
    input: JSON.stringify({ round: 1, questions: [], answers: [], draft: "## Task\nBuild a one-page site for a bakery.\n- Must work on a phone.\n## How to check it works\n- Passes a mobile viewport check." }),
    env,
  });
  spawnSync(process.execPath, [cli, "--feedback", "--run", "last", "--verdict", "bad", "--note", "should have been few-shot"], { env });
  const [run] = joinRuns(readEvents(env));
  assert.match(run.rulesHash, /^[0-9a-f]{12}$/);
  assert.equal(run.roundDetails[0].scoreFrom, run.scoreBefore);
  assert.equal(typeof run.roundDetails[0].scoreDelta, "number");
  assert.equal(run.feedback[0].verdict, "bad");
  assert.match(run.feedback[0].note, /few-shot/);
});

test("--show --full prints every field untruncated", () => {
  const env = tmpEnv();
  const cli = path.join(__dirname, "reprompt-log.js");
  const long = "word ".repeat(300).trim();
  logStart("r5", long, env);
  spawnSync(process.execPath, [cli, "--event", "technique", "--run", "r5"], {
    input: JSON.stringify({ chosen: "zero-shot", reason: "common task", considered: [{ technique: "few-shot", matched: false, why: "no labels" }] }),
    env,
  });
  logEnd("r5", { rounds: 0, skipped: false, technique: "zero-shot", examples: "none" }, "## Task\nDo it.", env);
  const shown = spawnSync(process.execPath, [cli, "--show", "--full"], { encoding: "utf8", env }).stdout;
  assert.ok(shown.includes(long));
  assert.match(shown, /\[technique decision\]/);
  assert.match(shown, /no labels/);
  assert.match(shown, /\[final prompt\]/);
});

test("--export writes SQLite and CSV copies of the log", () => {
  const env = tmpEnv();
  const cli = path.join(__dirname, "reprompt-log.js");
  const dir = path.dirname(env.REPROMPT_LOG_PATH);
  logStart("r6", "classify, with \"quotes\"\nand a newline", env);
  spawnSync(process.execPath, [cli, "--event", "technique", "--run", "r6"], {
    input: JSON.stringify({ chosen: "few-shot", reason: "labels", considered: [{ technique: "few-shot", matched: true, why: "labels" }] }),
    env,
  });
  spawnSync(process.execPath, [cli, "--event", "round", "--run", "r6"], { input: JSON.stringify({ round: 1, questions: [{ question: "q" }], answers: ["a"], draft: "## Task\nx" }), env });
  logEnd("r6", { rounds: 1, skipped: false, technique: "few-shot", examples: "approved" }, "## Task\nClassify tickets.", env);
  const db = path.join(dir, "out.db");
  const csv = path.join(dir, "csv");
  const res = spawnSync(process.execPath, [cli, "--export", "--db", db, "--csv", csv], { encoding: "utf8", env });
  assert.match(res.stdout, /1 run\(s\), 1 round\(s\)/);
  const { DatabaseSync } = require("node:sqlite");
  const d = new DatabaseSync(db);
  assert.equal(d.prepare("SELECT technique FROM runs WHERE runId='r6'").get().technique, "few-shot");
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM rounds").get().n, 1);
  assert.equal(d.prepare("SELECT matched FROM technique_considered").get().matched, 1);
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM events").get().n, 4);
  d.close();
  const runsCsv = fs.readFileSync(path.join(csv, "runs.csv"), "utf8");
  assert.match(runsCsv, /"classify, with ""quotes""\nand a newline"/);
});

test("events carry a schema version, --check flags missing pieces, export has a meta table", () => {
  const env = tmpEnv();
  const cli = path.join(__dirname, "reprompt-log.js");
  logStart("r7", "do a thing", env);
  logEnd("r7", { rounds: 2, skipped: false, technique: "zero-shot", examples: "none" }, "## Task\nDo a thing.", env);
  assert.ok(readEvents(env).every((e) => e.v === SCHEMA_VERSION));
  fs.appendFileSync(env.REPROMPT_LOG_PATH, "not json\n");
  const out = spawnSync(process.execPath, [cli, "--check"], { encoding: "utf8", env }).stdout;
  assert.match(out, /1 line\(s\) are not valid JSON/);
  assert.match(out, /Feedback: 0 of 1/);
  const db = path.join(path.dirname(env.REPROMPT_LOG_PATH), "m.db");
  spawnSync(process.execPath, [cli, "--export", "--db", db], { env });
  const { DatabaseSync } = require("node:sqlite");
  const d = new DatabaseSync(db);
  assert.equal(d.prepare("SELECT value FROM meta WHERE key='highestEventVersion'").get().value, String(SCHEMA_VERSION));
  d.close();
});

test("--finish keeps the coverage lines in the before-use event", () => {
  const { finishFromText } = require("./reprompt-log");
  const f = finishFromText("technique-reason: r\ncoverage: goal | covered | build a recommender\ncoverage: audience | assumed | solo developer\n=== final prompt\nhello");
  assert.deepEqual(f.beforeUse.coverage, [
    { item: "goal", status: "covered", source: "build a recommender" },
    { item: "audience", status: "assumed", source: "solo developer" },
  ]);
});

test("the gate result is logged at start, per round and at the end, and exported", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gate-log-"));
  const env = { ...process.env, REPROMPT_LOG_PATH: path.join(dir, "log.jsonl") };
  const L = require("./reprompt-log");
  L.logStart("g1", "make it better", env);
  L.logEvent("g1", "round", { round: 1, draft: "## Task\nDo a thing.\n\n- You must be careful.\n- Verify it works." }, env);
  L.logEnd("g1", { rounds: 1 }, "make it better", env);
  const run = L.joinRuns(L.readEvents(env))[0];
  assert.equal(run.gateGood, false);
  assert.ok(Array.isArray(run.gateBlockers));
  assert.equal(run.roundDetails[0].draftGateGood, false);
  assert.ok(run.roundDetails[0].draftGateBlockers.length > 0);
  assert.equal(run.gateGoodAfter, false);
  const { toTables } = require("./reprompt-export");
  const t = toTables(L.readEvents(env));
  assert.match(t.runRows[0].gateBlockers, /specificity|structure|constraints|verifiability/);
  assert.equal(t.roundRows[0].draftGateGood, 0);
});

test("--check and insights report coverage lines", () => {
  const { analyzeFeedback } = require("./reprompt-insights");
  const run = { runId: "c1", scoreAfter: 8, feedback: [{ verdict: "bad", note: "" }], beforeUse: { coverage: [{ item: "audience", status: "assumed", source: "x" }, { item: "goal", status: "covered", source: "y" }] } };
  const a = analyzeFeedback([run]);
  assert.deepEqual(a.coverage, { covered: 1, assumed: 1, assumedByItem: { audience: 1 } });
  assert.ok(a.suggestions.some((s) => /filled by assumption/.test(s)));
});
