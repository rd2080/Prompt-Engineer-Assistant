"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { parseRequest, decide } = require("./run-loop");
const { GATED_ACTIONS, loopStep, gatedHits } = require("./run-mode");
const { buildOutput } = require("./reprompt-hook");

const CLI = path.join(__dirname, "run-loop.js");
const runCli = (input) => spawnSync(process.execPath, [CLI], { input, encoding: "utf8" });

test("CLI answers run for an ordinary action in autonomous mode", () => {
  const r = runCli(JSON.stringify({ mode: "autonomous", doneList: ["site builds"], results: {}, action: "write the home page" }));
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.decision, "run");
  assert.equal(out.status, "continue");
  assert.deepEqual(out.gated, []);
});

test("CLI answers done when every done-list item passes", () => {
  const r = runCli(JSON.stringify({ mode: "autonomous", doneList: ["a", "b"], results: { a: true, b: true }, evidence: { a: "checked 2 files", b: "checked 1 file" }, action: "final check" }));
  assert.equal(JSON.parse(r.stdout).status, "done");
});

test("CLI asks before a gated action in gated mode and names the gate", () => {
  const r = runCli(JSON.stringify({ mode: "gated", doneList: ["x"], results: {}, action: "git push origin main" }));
  const out = JSON.parse(r.stdout);
  assert.equal(out.decision, "ask");
  assert.equal(out.status, "ask");
  assert.deepEqual(out.gated, ["main"]);
});

test("CLI runs a gated action in autonomous mode (the user chose no prompts there)", () => {
  const out = decide({ mode: "autonomous", doneList: ["x"], results: {}, action: "git push origin main" });
  assert.equal(out.decision, "run");
});

test("CLI refuses an autonomous run with an empty done-list", () => {
  const out = decide({ mode: "autonomous", doneList: [], results: {}, action: "anything" });
  assert.equal(out.status, "blocked");
  assert.match(out.reason, /non-empty done-list/);
});

test("CLI exits 2 on input it cannot read, with a reason", () => {
  assert.equal(runCli("not json").status, 2);
  assert.equal(runCli(JSON.stringify({ mode: "fast" })).status, 2);
  assert.equal(runCli(JSON.stringify({ mode: "step", doneList: [1] })).status, 2);
  assert.equal(runCli(JSON.stringify({ mode: "step", results: [] })).status, 2);
  assert.match(runCli(JSON.stringify({ mode: "fast" })).stderr, /mode must be one of/);
});

test("parseRequest fills defaults for optional fields", () => {
  const req = parseRequest(JSON.stringify({ mode: "step" }));
  assert.deepEqual(req, { mode: "step", doneList: [], results: {}, evidence: {}, checks: {}, action: "", statePath: undefined, runId: undefined });
});

test("loopStep refuses an empty done-list only in autonomous mode", () => {
  assert.equal(loopStep("step", [], {}, "x").status, "continue");
  assert.equal(loopStep("autonomous", [], {}, "x").status, "blocked");
});

test("every mode that ends in a runnable prompt carries the run-mode question", () => {
  const cases = [
    "/reprompt --goal ship the login fix with tests",
    "/reprompt --workflow compare three parsers in parallel",
    "/reprompt --team build a small blog with three agents",
    "/reprompt --build a todo app with tests and a done-list",
  ];
  for (const prompt of cases) {
    const ctx = buildOutput(prompt, {}, "run-x").hookSpecificOutput.additionalContext;
    assert.match(ctx, /Run mode \(required: after the user picks Run it now/, `missing run mode for: ${prompt}`);
  }
});

test("the skill's gated list matches the code's gated list (no drift)", () => {
  const skill = fs.readFileSync(path.join(__dirname, "..", "SKILL.md"), "utf8");
  for (const g of GATED_ACTIONS) {
    assert.ok(skill.toLowerCase().includes(g.label.toLowerCase()), `SKILL.md is missing the gated action: ${g.label}`);
  }
});

test("the skill tells the model to call run-loop before each action", () => {
  const skill = fs.readFileSync(path.join(__dirname, "..", "SKILL.md"), "utf8");
  assert.match(skill, /run-loop\.js/);
});

test("the skill says what to do when web search is denied for example sources", () => {
  const skill = fs.readFileSync(path.join(__dirname, "..", "SKILL.md"), "utf8");
  assert.match(skill, /web search is denied or unavailable/);
  assert.match(skill, /name no companies, products or tools/);
  assert.doesNotMatch(skill, /list companies from memory/);
});

test("the skill's final-prompt rules stop prompts asking for unavailable tools or false 'sent' messages", () => {
  const skill = fs.readFileSync(path.join(__dirname, "..", "SKILL.md"), "utf8");
  assert.match(skill, /Placeholder images are SVG files/);
  assert.match(skill, /"not connected yet" note, never a "sent" message/);
});

test("typing /reprompt with no text shows a visible hint, not only model context", () => {
  const out = buildOutput("/reprompt", {}, "run-empty");
  assert.match(out.systemMessage, /Type your rough prompt after \/reprompt/);
});

test("gated and step runs stop with done once every item passes (no endless loop)", () => {
  assert.equal(loopStep("gated", ["x"], { x: true }, "write code", { x: "found 12 postings" }).status, "done");
  assert.equal(loopStep("step", ["x"], { x: true }, "write code", { x: "found 12 postings" }).status, "done");
  assert.equal(decide({ mode: "gated", doneList: ["x"], results: { x: true }, evidence: { x: "found 12 postings" }, action: "write code" }).decision, "stop");
});

test("a blocked request is held, never reported as run", () => {
  const out = decide({ mode: "autonomous", doneList: [], results: {}, action: "anything" });
  assert.equal(out.status, "blocked");
  assert.equal(out.decision, "hold");
  assert.notEqual(out.decision, "run");
});

test("the gate catches rm with any flag order and does not flag the word charge alone", () => {
  assert.deepEqual(gatedHits("rm -fr dist"), ["delete"]);
  assert.deepEqual(gatedHits("rm -Rf build"), ["delete"]);
  assert.deepEqual(gatedHits("charge the battery"), []);
  assert.deepEqual(gatedHits("charge my card for the order"), ["spend"]);
});

test("the sentence that lists gated actions names all four of them (sentence-level drift guard)", () => {
  const skill = fs.readFileSync(path.join(__dirname, "..", "SKILL.md"), "utf8");
  const line = skill.split("\n").find((l) => /Ask before critical actions/.test(l) && /gated action/.test(l));
  assert.ok(line, "no line lists the gated actions for the ask-before mode");
  for (const g of GATED_ACTIONS) {
    assert.ok(line.toLowerCase().includes(g.label.toLowerCase()), `gate list line is missing: ${g.label}`);
  }
});

test("progress saved in a state file survives across separate calls", () => {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "rp-state-"));
  const statePath = path.join(dir, "state", "run.json");
  const call = (body) => spawnSync(process.execPath, [CLI], { input: JSON.stringify(body), encoding: "utf8" });
  const base = { mode: "autonomous", doneList: ["site builds", "tests pass"], statePath };
  const first = JSON.parse(call({ ...base, results: { "site builds": true }, checks: { "site builds": "node --version" }, action: "write page" }).stdout);
  assert.equal(first.status, "continue");
  // A later call, after a context reset, sends only the new check.
  const second = JSON.parse(call({ ...base, results: { "tests pass": true }, checks: { "tests pass": "node --version" }, action: "final check" }).stdout);
  assert.equal(second.status, "done", "the earlier check-proven result must still count");
  const saved = JSON.parse(fs.readFileSync(statePath, "utf8"));
  assert.deepEqual(saved.results, { "site builds": true, "tests pass": true });
  assert.match(saved.evidence["tests pass"], /^check passed \(run check\): node --version/);
  assert.equal(fs.statSync(statePath).mode & 0o777, 0o600);
});

test("a state path that is not a string is refused", () => {
  const r = runCli(JSON.stringify({ mode: "step", statePath: 42 }));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /statePath/);
});

test("the skill tells the model to keep progress in a state file", () => {
  const skill = fs.readFileSync(path.join(__dirname, "..", "SKILL.md"), "utf8");
  assert.match(skill, /statePath/);
  assert.match(skill, /progress survives a context reset/);
});

test("the skill runs the example validator on search results before showing them", () => {
  const skill = fs.readFileSync(path.join(__dirname, "..", "SKILL.md"), "utf8");
  assert.match(skill, /scripts\/example-search\.js/);
  assert.match(skill, /If it exits 1/);
});

test("the chosen run mode is written to the run log when a runId is given", () => {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "rp-runmode-"));
  const logFile = path.join(dir, "log.jsonl");
  const r = spawnSync(process.execPath, [CLI], {
    input: JSON.stringify({ mode: "gated", doneList: ["x"], results: {}, action: "write code", runId: "run-42" }),
    encoding: "utf8",
    env: { ...process.env, REPROMPT_LOG_PATH: logFile, REPROMPT_LOG: "1" },
  });
  assert.equal(r.status, 0, r.stderr);
  const events = fs.readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const modeEvent = events.find((e) => e.type === "run-mode");
  assert.ok(modeEvent, "a run-mode event must be written");
  assert.equal(modeEvent.runId, "run-42");
  assert.equal(modeEvent.mode, "gated");
});

test("without a runId no run-mode event is written, but every run check is logged", () => {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "rp-nomode-"));
  const logFile = path.join(dir, "log.jsonl");
  spawnSync(process.execPath, [CLI], {
    input: JSON.stringify({ mode: "step", doneList: [], results: {}, action: "x" }),
    encoding: "utf8",
    env: { ...process.env, REPROMPT_LOG_PATH: logFile, REPROMPT_LOG: "1" },
  });
  const lines = fs.readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.some((e) => e.type === "run-mode"), false);
  assert.equal(lines.find((e) => e.event === "run-check").mode, "step");
});

test("the run-mode choices and Run it now say in plain words what they do", () => {
  const skill = fs.readFileSync(path.join(__dirname, "..", "SKILL.md"), "utf8");
  assert.match(skill, /in plain words: do it all without asking/);
  assert.match(skill, /in plain words: check with me before anything public, deleted or paid/);
  assert.match(skill, /in plain words: one step at a time, you drive/);
  assert.match(skill, /paste the prompt into any AI tool/);
});

test("a done-item marked true with no evidence stays pending, and the reason says why", () => {
  const out = decide({ mode: "autonomous", doneList: ["25 postings"], results: { "25 postings": true }, action: "write page" });
  assert.equal(out.status, "continue");
  assert.match(out.reason, /no evidence yet for: 25 postings/);
});

test("blank evidence does not prove a done-item", () => {
  const out = decide({ mode: "autonomous", doneList: ["x"], results: { x: true }, evidence: { x: "   " }, action: "write page" });
  assert.equal(out.status, "continue");
});

test("evidence must be an object of strings, else the request is refused", () => {
  assert.equal(runCli(JSON.stringify({ mode: "step", evidence: [] })).status, 2);
  assert.equal(runCli(JSON.stringify({ mode: "step", evidence: { x: 3 } })).status, 2);
  assert.match(runCli(JSON.stringify({ mode: "step", evidence: { x: 3 } })).stderr, /each evidence value must be a string/);
});

test("check-proven evidence is kept across separate calls", () => {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "rp-evidence-"));
  const statePath = path.join(dir, "run", "progress.json");
  const call = (body) => spawnSync(process.execPath, [CLI], { input: JSON.stringify(body), encoding: "utf8" });
  const base = { mode: "autonomous", doneList: ["25 postings", "25 profiles"], statePath };
  call({ ...base, results: { "25 postings": true }, checks: { "25 postings": "node --version" }, action: "collect postings" });
  const second = JSON.parse(call({ ...base, results: { "25 profiles": true }, checks: { "25 profiles": "node --version" }, action: "collect profiles" }).stdout);
  assert.equal(second.status, "done");
  const saved = JSON.parse(fs.readFileSync(statePath, "utf8"));
  assert.match(saved.evidence["25 postings"], /^check passed/);
});

test("a claim Claude makes alone is not carried into a later call", () => {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "rp-claim-"));
  const statePath = path.join(dir, "progress.json");
  const call = (body) => spawnSync(process.execPath, [CLI], { input: JSON.stringify(body), encoding: "utf8" });
  const base = { mode: "autonomous", doneList: ["25 postings", "25 profiles"], statePath };
  call({ ...base, results: { "25 postings": true }, evidence: { "25 postings": "25 links checked" }, action: "collect postings" });
  const second = JSON.parse(call({ ...base, results: { "25 profiles": true }, checks: { "25 profiles": "node --version" }, action: "collect profiles" }).stdout);
  assert.equal(second.status, "continue", "the unproved claim must be proved again");
});

test("the skill makes the run-mode question and the run check required, and asks for evidence", () => {
  const skill = fs.readFileSync(path.join(__dirname, "..", "SKILL.md"), "utf8");
  assert.match(skill, /This step is required: until the user answers the form, make no tool call of any kind/);
  assert.match(skill, /The run check is required/);
  assert.match(skill, /`evidence`/);
});

test("a check command decides the item: exit 0 passes it, a failing check beats the model's own true", () => {
  const passing = JSON.parse(runCli(JSON.stringify({ mode: "autonomous", doneList: ["file"], results: {}, checks: { file: 'node -e "process.exit(0)"' }, action: "final" })).stdout);
  assert.equal(passing.status, "done");
  const failing = JSON.parse(runCli(JSON.stringify({ mode: "autonomous", doneList: ["links"], results: { links: true }, evidence: { links: "made up" }, checks: { links: 'node -e "process.exit(1)"' }, action: "final" })).stdout);
  assert.equal(failing.status, "continue");
});

test("checks must be a map of non-empty command strings, else the request is refused", () => {
  assert.equal(runCli(JSON.stringify({ mode: "step", checks: [] })).status, 2);
  assert.equal(runCli(JSON.stringify({ mode: "step", checks: { x: "  " } })).status, 2);
});

test("stale evidence (an earlier run or an assumption) does not prove a done-item", () => {
  const out = decide({ mode: "autonomous", doneList: ["x"], results: { x: true }, evidence: { x: "verified earlier on local DB; same code path" }, action: "write page" });
  assert.equal(out.status, "continue");
  assert.match(out.reason, /no evidence yet for: x/);
});

test("evidence with no count, link, file or command does not prove a done-item", () => {
  const out = decide({ mode: "autonomous", doneList: ["x"], results: { x: true }, evidence: { x: "app container running; chat answered" }, action: "write page" });
  assert.equal(out.status, "continue");
});

test("fresh evidence that names a count or a command proves a done-item", () => {
  assert.equal(decide({ mode: "autonomous", doneList: ["x"], results: { x: true }, evidence: { x: "Stored 18 chunks on Neon" }, action: "write page" }).status, "done");
  assert.equal(decide({ mode: "autonomous", doneList: ["x"], results: { x: true }, evidence: { x: "check passed: npm test" }, action: "write page" }).status, "done");
});

test("a check command that exits 0 proves its done-item", () => {
  const r = runCli(JSON.stringify({ mode: "step", doneList: ["probe"], results: { probe: true }, checks: { probe: "node --version" }, action: "probe" }));
  assert.equal(JSON.parse(r.stdout).status, "done");
});

test("a trivial check command (true) is refused and does not prove the item", () => {
  const r = runCli(JSON.stringify({ mode: "step", doneList: ["probe"], results: { probe: true }, checks: { probe: "true" }, action: "probe" }));
  const out = JSON.parse(r.stdout);
  assert.equal(out.status, "continue");
  assert.match(out.reason, /1 item\(s\) pending/);
});

test("evidence Claude writes itself does not get the run check's trusted wording", () => {
  const out = decide({ mode: "autonomous", doneList: ["x"], results: { x: true }, evidence: { x: "check passed: looks fine" }, action: "write page" });
  assert.equal(out.status, "continue");
});
