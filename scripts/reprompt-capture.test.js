"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const { captureRun, hook, findTranscript } = require("./reprompt-capture");
const { logStart, appendEvent, readEvents, joinRuns, finishFromText, roundFromText } = require("./reprompt-log");

const PROMPT_V1 = "## Role\nYou are a careful developer.\n\n## Task\nBuild a todo app as one web page.\n\n## Rules\n- One index.html file.\n- Save tasks in localStorage.\n\n## How to check it works\n- Adding a task shows it in the list.";
const PROMPT_V2 = `${PROMPT_V1}\n- Deleting a task removes it from storage.`;

function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rpt-capture-"));
  return { dir, env: { ...process.env, REPROMPT_LOG: "1", REPROMPT_LOG_PATH: path.join(dir, "log.jsonl") } };
}

let n = 0;
const at = (s) => new Date(Date.parse("2026-11-16T10:00:00Z") + s * 1000).toISOString();
const user = (s, content, extra = {}) => ({ type: "user", uuid: `u${++n}`, timestamp: at(s), sessionId: "S1", cwd: "/w", version: "2.1.325", gitBranch: "main", message: { role: "user", content }, ...extra });
const assistant = (s, content) => ({ type: "assistant", uuid: `a${++n}`, timestamp: at(s), sessionId: "S1", message: { role: "assistant", model: "test-model", id: `m${n}`, content, usage: { input_tokens: 100, output_tokens: 50 } } });

function writeTranscript(dir) {
  const blockedCmd = `node "/p/scripts/reprompt-log.js" --event technique --run r1 <<'RPT_EOF'\n{"chosen": "zero-shot", "reason": "common task"}\nRPT_EOF`;
  const entries = [
    { type: "queue-operation", operation: "enqueue", timestamp: at(0) },
    user(1, "/reprompt make a todo app"),
    { type: "attachment", uuid: "att1", timestamp: at(1), attachment: { type: "prompt_snapshot", systemPrompt: ["huge"] } },
    { type: "attachment", uuid: "att2", timestamp: at(1), attachment: { type: "hook_additional_context", content: ["RE-PROMPT PROTOCOL START"] } },
    assistant(2, [{ type: "text", text: "Prompt score: 1.6/10. 1. Where should it run?" }]),
    user(3, "In the browser"),
    assistant(4, [{ type: "tool_use", id: "tq1", name: "AskUserQuestion", input: { questions: [{ question: "Where are tasks saved?", options: [{ label: "localStorage" }, { label: "Database" }] }] } }]),
    user(5, [{ type: "tool_result", tool_use_id: "tq1", content: "User answered: localStorage" }], { toolUseResult: { answers: { "Where are tasks saved?": "localStorage" } } }),
    assistant(6, [{ type: "tool_use", id: "tb1", name: "Bash", input: { command: blockedCmd } }]),
    user(7, [{ type: "tool_result", tool_use_id: "tb1", is_error: true, content: "Contains brace with quote character (expansion obfuscation)" }]),
    assistant(8, [{ type: "text", text: `Score: 1.6 -> 6.3/10\n\n\`\`\`\n${PROMPT_V1}\n\`\`\`\n\nBefore you use this` }]),
    user(9, "Can you also make delete remove it from storage?"),
    assistant(10, [{ type: "text", text: `Updated:\n\n\`\`\`\n${PROMPT_V2}\n\`\`\`` }]),
    user(11, "Great, sending it now."),
    assistant(12, [{ type: "text", text: "Good luck." }]),
    user(13, "/reprompt write a cover letter"),
    assistant(14, [{ type: "text", text: "Prompt score: 2.0/10." }]),
  ];
  const file = path.join(dir, "S1.jsonl");
  fs.writeFileSync(file, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  return file;
}

function startRun(env, file, runId = "r1", prompt = "make a todo app") {
  // The start event carries the transcript's clock, as the real hook's would.
  appendEvent({ type: "start", runId, prompt, scoreBefore: 1, sessionId: "S1", transcriptPath: file, ts: at(1) }, env);
  return readEvents(env).find((e) => e.type === "start" && e.runId === runId);
}

test("captures every turn of the run and stops at the next /reprompt", () => {
  const { dir, env } = tmp();
  const file = writeTranscript(dir);
  const start = startRun(env, file);
  const added = captureRun(start, file, env);
  const turns = readEvents(env).filter((e) => e.type === "turn");
  assert.equal(added, turns.length);
  assert.ok(turns.some((t) => t.role === "user" && t.text === "Great, sending it now."), "keeps follow-up messages");
  assert.ok(!turns.some((t) => /cover letter/.test(t.text || "")), "next /reprompt belongs to another run");
  assert.ok(!turns.some((t) => t.attachmentType === "prompt_snapshot"), "skips the harness system prompt");
  assert.ok(turns.some((t) => t.attachmentType === "hook_additional_context"), "keeps hook context");
  const firstUser = turns.find((t) => t.role === "user");
  assert.deepEqual(firstUser.meta, { cwd: "/w", gitBranch: "main", version: "2.1.325" });
});

test("capturing twice adds nothing new", () => {
  const { dir, env } = tmp();
  const file = writeTranscript(dir);
  const start = startRun(env, file);
  captureRun(start, file, env);
  assert.equal(captureRun(start, file, env), 0);
});

test("a run finished in follow-up gets a status, the latest prompt and its score", () => {
  const { dir, env } = tmp();
  const file = writeTranscript(dir);
  captureRun(startRun(env, file), file, env);
  const run = joinRuns(readEvents(env)).find((r) => r.runId === "r1");
  assert.equal(run.status, "finished after follow-up");
  assert.equal(run.finalPromptLatest, PROMPT_V2);
  assert.equal(run.deliveries.length, 2);
  assert.equal(run.followUps, 2);
  assert.equal(typeof run.scoreLatest, "number");
  assert.equal(run.usage["test-model"].output, 300);
});

test("questions, answers and AskUserQuestion choices are recorded", () => {
  const { dir, env } = tmp();
  const file = writeTranscript(dir);
  captureRun(startRun(env, file), file, env);
  const run = joinRuns(readEvents(env)).find((r) => r.runId === "r1");
  assert.equal(run.exchanges[0].answered, "In the browser");
  assert.match(run.exchanges[0].asked, /Where should it run/);
  assert.deepEqual(run.choices[0].answers, { "Where are tasks saved?": "localStorage" });
  assert.equal(run.choices[0].questions[0].question, "Where are tasks saved?");
});

test("a blocked log call is recovered from the conversation", () => {
  const { dir, env } = tmp();
  const file = writeTranscript(dir);
  captureRun(startRun(env, file), file, env);
  const run = joinRuns(readEvents(env)).find((r) => r.runId === "r1");
  assert.equal(run.recoveredLogCalls.length, 1);
  assert.equal(run.recoveredLogCalls[0].kind, "technique");
  assert.equal(run.recoveredLogCalls[0].blocked, true);
  assert.equal(run.recoveredLogCalls[0].payload.chosen, "zero-shot");
});

test("the Stop hook captures by session id and is silent", () => {
  const { dir, env } = tmp();
  const file = writeTranscript(dir);
  startRun(env, file);
  const res = spawnSync(process.execPath, [path.join(__dirname, "reprompt-capture.js"), "--hook"], {
    input: JSON.stringify({ session_id: "S1", transcript_path: file }),
    encoding: "utf8",
    env,
  });
  assert.equal(res.status, 0);
  assert.equal(res.stdout, "");
  assert.ok(readEvents(env).some((e) => e.type === "turn"));
});

test("the hook does nothing in a session without a /reprompt run", () => {
  const { dir, env } = tmp();
  const file = writeTranscript(dir);
  startRun(env, file);
  assert.equal(hook({ session_id: "OTHER", transcript_path: path.join(dir, "none.jsonl") }, env), 0);
});

test("findTranscript falls back to searching when the recorded path lost the run", () => {
  const { dir } = tmp();
  const projects = path.join(dir, "projects");
  fs.mkdirSync(path.join(projects, "p1"), { recursive: true });
  const real = writeTranscript(path.join(projects, "p1"));
  const stub = path.join(dir, "stub.jsonl");
  fs.writeFileSync(stub, `${JSON.stringify({ type: "session-owner" })}\n`);
  assert.equal(findTranscript({ prompt: "make a todo app", ts: at(1), transcriptPath: stub }, projects), real);
});

test("--finish text and round text parse into the logged fields", () => {
  const f = finishFromText(
    "technique-reason: common task\nconsidered: zero-shot | yes | rules define it\nconsidered: reference-material | no | nothing to copy\nexamples-status: Not needed\nassumption: runs in a browser\nstill-weak: verifiability\nclosing-question: Run it?\n=== final prompt\n## Task\nDo it."
  );
  assert.equal(f.reason, "common task");
  assert.deepEqual(f.considered[1], { technique: "reference-material", matched: false, why: "nothing to copy" });
  assert.deepEqual(f.beforeUse.assumptions, ["runs in a browser"]);
  assert.equal(f.finalPrompt, "## Task\nDo it.");
  const r = roundFromText("round: 2\nquestion: Where? | options: web; cli\nanswer: web\nskip-chosen: no\n=== draft\n## Task\nX");
  assert.deepEqual(r.questions, [{ question: "Where?", options: ["web", "cli"] }]);
  assert.equal(r.round, 2);
  assert.equal(r.skipChosen, false);
  assert.equal(r.draft, "## Task\nX");
});

test("--finish writes technique, before-use and end events", () => {
  const { env } = tmp();
  logStart("r9", "make a todo app", env, {});
  const res = spawnSync(
    process.execPath,
    [path.join(__dirname, "reprompt-log.js"), "--finish", "--run", "r9", "--rounds", "1", "--skipped", "no", "--technique", "zero-shot", "--examples", "none", "--model", "m"],
    { input: `technique-reason: common\nconsidered: zero-shot | yes | fits\n=== final prompt\n${PROMPT_V1}\n`, encoding: "utf8", env }
  );
  assert.equal(res.status, 0);
  const run = joinRuns(readEvents(env)).find((r) => r.runId === "r9");
  assert.equal(run.finalPrompt, PROMPT_V1);
  assert.equal(run.techniqueDecision.chosen, "zero-shot");
  assert.equal(run.techniqueReason, "common");
  assert.ok(run.beforeUse);
  assert.equal(run.status, "finished");
});

test("two runs with the same prompt each get their own /reprompt message", () => {
  const { dir, env } = tmp();
  const t = (s) => new Date(Date.parse("2026-11-16T12:00:00Z") + s * 1000).toISOString();
  const entries = [
    { type: "user", uuid: "x1", timestamp: t(0), message: { role: "user", content: "<command-message>reprompter:reprompter</command-message>\n<command-name>/reprompter:reprompter</command-name>\n<command-args>make a dashboard</command-args>" } },
    { type: "assistant", uuid: "x2", timestamp: t(5), message: { role: "assistant", content: [{ type: "text", text: "first run" }] } },
  ];
  const projects = path.join(dir, "projects");
  fs.mkdirSync(path.join(projects, "p1"), { recursive: true });
  const a = path.join(projects, "p1", "a.jsonl");
  fs.writeFileSync(a, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const later = entries.map((e) => ({ ...e, uuid: `${e.uuid}b`, timestamp: new Date(Date.parse(e.timestamp) + 20000).toISOString() }));
  later[1].message = { role: "assistant", content: [{ type: "text", text: "second run" }] };
  const b = path.join(projects, "p1", "b.jsonl");
  fs.writeFileSync(b, later.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const start2 = { runId: "r2", prompt: "make a dashboard", ts: t(20) };
  assert.equal(findTranscript(start2, projects), b, "picks the transcript whose message is closest in time");
  appendEvent({ type: "start", ...start2 }, env);
  captureRun(start2, b, env);
  const run = joinRuns(readEvents(env)).find((r) => r.runId === "r2");
  assert.equal(run.turns[0].text, "/reprompter:reprompter make a dashboard", "slash command tags become what was typed");
  assert.match(run.turns[1].text, /second run/);
});

test("secrets are masked and files that may hold them are not stored", () => {
  const { dir, env } = tmp();
  const file = path.join(dir, "S2.jsonl");
  const secretKey = "sk-proj-abcdefghijklmnop1234567890";
  const entries = [
    user(1, "/reprompt set up the api client"),
    assistant(2, [
      { type: "text", text: `Use key ${secretKey} and password=hunter2hunter2 in the config.` },
      { type: "tool_use", id: "tenv", name: "Read", input: { file_path: "/w/.env" } },
    ]),
    user(3, [{ type: "tool_result", tool_use_id: "tenv", content: "API_KEY=abc123abc123abc123" }], { toolUseResult: { file: { content: "API_KEY=abc123abc123abc123" } } }),
    assistant(4, [
      { type: "tool_use", id: "tgrep", name: "Bash", input: { command: "git log --oneline" } },
    ]),
    user(5, [{ type: "tool_result", tool_use_id: "tgrep", content: "Authorization: Bearer abcdefghijklmnopqrstuvwx" }]),
    assistant(6, [{ type: "text", text: "Done." }]),
  ];
  fs.writeFileSync(file, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const start = startRun(env, file, "r2", "set up the api client");
  captureRun(start, file, env);
  const stored = JSON.stringify(readEvents(env).filter((e) => e.type === "turn"));
  assert.ok(!stored.includes(secretKey), "API key in assistant text is masked");
  assert.ok(!stored.includes("hunter2hunter2"), "password pair is masked");
  assert.ok(!stored.includes("abc123abc123abc123"), "contents of .env are not stored");
  assert.ok(stored.includes("[not stored"), "the hidden read is marked");
  assert.ok(!stored.includes("abcdefghijklmnopqrstuvwx"), "bearer token in a normal tool result is masked");
  assert.ok(stored.includes("git log --oneline"), "ordinary tool input is kept");
});

test("a write to a flagged file keeps only its path, never its content", () => {
  const { dir, env } = tmp();
  const file = path.join(dir, "W1.jsonl");
  const leak = ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dc"].join("_");
  const entries = [
    user(1, "/reprompt write the deploy config"),
    assistant(2, [{ type: "tool_use", id: "twrite", name: "Write", input: { file_path: "/w/config/production.env", content: `KEY=${leak}` } }]),
    user(3, [{ type: "tool_result", tool_use_id: "twrite", content: "written" }]),
    assistant(4, [{ type: "text", text: "Done." }]),
  ];
  fs.writeFileSync(file, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  captureRun(startRun(env, file, "r3", "write the deploy config"), file, env);
  const stored = JSON.stringify(readEvents(env).filter((e) => e.type === "turn"));
  assert.ok(!stored.includes("4eC39"), "content written to a flagged file must not be stored");
  assert.ok(stored.includes("/w/config/production.env"), "the path is kept so the log shows what was touched");
});

test("newly covered secret files (.pgpass, service account JSON) are hidden", () => {
  const { dir, env } = tmp();
  const file = path.join(dir, "W2.jsonl");
  const entries = [
    user(1, "/reprompt check the db login"),
    assistant(2, [{ type: "tool_use", id: "tpg", name: "Read", input: { file_path: "/home/u/.pgpass" } }]),
    user(3, [{ type: "tool_result", tool_use_id: "tpg", content: "db.internal:5432:app:admin:OnlyInFile" }]),
    assistant(4, [{ type: "tool_use", id: "tsa", name: "Read", input: { file_path: "/w/service-account-prod.json" } }]),
    user(5, [{ type: "tool_result", tool_use_id: "tsa", content: "{\"private_key_id\":\"OnlyInServiceAccount\"}" }]),
    assistant(6, [{ type: "text", text: "Done." }]),
  ];
  fs.writeFileSync(file, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  captureRun(startRun(env, file, "r4", "check the db login"), file, env);
  const stored = JSON.stringify(readEvents(env).filter((e) => e.type === "turn"));
  assert.ok(!stored.includes("OnlyInFile"), ".pgpass contents must not be stored");
  assert.ok(!stored.includes("OnlyInServiceAccount"), "service account contents must not be stored");
});
