"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const mem = require("./project-memory");
const { buildOutput } = require("./reprompt-hook");

const SCRIPT = path.join(__dirname, "project-memory.js");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "reprompt-mem-"));
const cli = (cwd, ...args) =>
  spawnSync("node", [SCRIPT, "--cwd", cwd, ...args], { encoding: "utf8", env: { ...process.env, REPROMPT_MEMORY: "" } });
const ctx = (o) => o.hookSpecificOutput.additionalContext;

test("save, load and replace the same key", () => {
  const d = tmp();
  assert.deepStrictEqual(mem.loadFacts(d, {}), []);
  assert.ok(mem.saveFact(d, "stack", "Node 22", "run1", {}).ok);
  assert.ok(mem.saveFact(d, "Test Command", "npm test", "user", {}).ok);
  assert.ok(mem.saveFact(d, "stack", "Node 22, Jest", "run2", {}).ok);
  const facts = mem.loadFacts(d, {});
  assert.strictEqual(facts.length, 2);
  const stack = facts.find((f) => f.key === "stack");
  assert.strictEqual(stack.value, "Node 22, Jest");
  assert.strictEqual(stack.source, "run2");
  assert.ok(facts.some((f) => f.key === "test-command"));
  const file = JSON.parse(fs.readFileSync(mem.memoryPath(d), "utf8"));
  assert.strictEqual(file.version, 1);
  assert.ok(file.updatedAt);
});

test("limits: 40 facts and 300 characters", () => {
  const d = tmp();
  for (let i = 0; i < 40; i++) assert.ok(mem.saveFact(d, `k${i}`, "v", "user", {}).ok);
  assert.strictEqual(mem.saveFact(d, "extra", "v", "user", {}).ok, false);
  assert.ok(mem.saveFact(d, "k0", "replaced", "user", {}).ok);
  assert.strictEqual(mem.loadFacts(d, {}).length, 40);
  mem.saveFact(d, "k1", "x".repeat(500), "user", {});
  assert.strictEqual(mem.loadFacts(d, {}).find((f) => f.key === "k1").value.length, 300);
});

test("corrupt or wrong-shape file is treated as empty", () => {
  const d = tmp();
  fs.mkdirSync(path.join(d, ".reprompt"));
  fs.writeFileSync(mem.memoryPath(d), "{not json");
  assert.deepStrictEqual(mem.loadFacts(d, {}), []);
  assert.ok(mem.saveFact(d, "stack", "Go", "user", {}).ok);
  assert.strictEqual(mem.loadFacts(d, {}).length, 1);
  fs.writeFileSync(mem.memoryPath(d), '{"facts":"nope"}');
  assert.deepStrictEqual(mem.loadFacts(d, {}), []);
});

test("forget and clear", () => {
  const d = tmp();
  mem.saveFact(d, "a", "1", "user", {});
  mem.saveFact(d, "b", "2", "user", {});
  assert.strictEqual(mem.forgetFact(d, "a"), true);
  assert.strictEqual(mem.forgetFact(d, "a"), false);
  assert.strictEqual(mem.loadFacts(d, {}).length, 1);
  mem.clearFacts(d);
  assert.deepStrictEqual(mem.loadFacts(d, {}), []);
});

test("REPROMPT_MEMORY=0 disables loading, saving and hook context", () => {
  const d = tmp();
  mem.saveFact(d, "stack", "Node", "user", {});
  const off = { REPROMPT_MEMORY: "0" };
  assert.deepStrictEqual(mem.loadFacts(d, off), []);
  assert.strictEqual(mem.saveFact(d, "x", "y", "user", off).ok, false);
  const c = ctx(buildOutput("/reprompt fix the bug", off, "r1", d));
  assert.ok(!c.includes("Remembered project facts"));
  assert.ok(!c.includes("project-memory.js"));
});

test("CLI --set, --list, --forget, --clear", () => {
  const d = tmp();
  assert.match(cli(d, "--list").stdout, /No remembered facts/);
  assert.match(cli(d, "--set", "stack=Node 22, Jest").stdout, /Saved/);
  assert.match(cli(d, "--list").stdout, /stack: Node 22, Jest/);
  assert.match(cli(d, "--forget", "stack").stdout, /Forgotten/);
  cli(d, "--set", "tone=formal");
  assert.match(cli(d, "--clear").stdout, /Cleared/);
  assert.match(cli(d, "--list").stdout, /No remembered facts/);
  assert.strictEqual(cli(d, "--set", "bad").status, 0);
});

test("hook output lists facts, do-not-ask line and save command", () => {
  const d = tmp();
  mem.saveFact(d, "stack", "Node 22, Jest", "user", {});
  const out = buildOutput("/reprompt fix the bug in login", {}, "r1", d);
  const c = ctx(out);
  assert.ok(c.includes("Remembered project facts"));
  assert.ok(c.includes("stack: Node 22, Jest"));
  assert.ok(c.includes("Do not ask the user about these again"));
  assert.ok(c.includes(`node "${__dirname}/project-memory.js" --set-stdin <key> <<'EOF'`));
  assert.ok(!c.includes("--cwd"), "the folder path is not put into the shell command");
  assert.ok(c.includes("Never save secrets"));
  assert.match(out.systemMessage, /Remembered 1 project fact\./);
});

test("hook output has no remembered-facts text when there are none", () => {
  const d = tmp();
  const out = buildOutput("/reprompt fix the bug in login", {}, "r1", d);
  assert.ok(!ctx(out).includes("Remembered project facts"));
  assert.ok(!out.systemMessage.includes("Remembered"));
  assert.ok(ctx(out).includes("--set-stdin"));
});

test("--set-stdin takes the value from stdin, with no shell expansion", () => {
  const d = tmp();
  const r = require("node:child_process").spawnSync(process.execPath, [SCRIPT, "--cwd", d, "--set-stdin", "tone"], {
    input: "formal $(touch /tmp/should-not-exist)\n",
    encoding: "utf8",
  });
  assert.match(r.stdout, /Saved/);
  assert.strictEqual(mem.loadFacts(d, {})[0].value, "formal $(touch /tmp/should-not-exist)");
});

test("saves leave no lock or temp file behind and never a half-written memory file", () => {
  const d = tmp();
  for (let i = 0; i < 5; i++) mem.saveFact(d, `k${i}`, `v${i}`, "user", {});
  const files = fs.readdirSync(path.join(d, ".reprompt"));
  assert.deepStrictEqual(files.sort(), ["project-memory.json"]);
  assert.strictEqual(mem.loadFacts(d, {}).length, 5);
});

test("second run in the same project sees the fact saved by the first", () => {
  const d = tmp();
  const run1 = buildOutput("/reprompt add a login form", {}, "run1", d);
  assert.ok(!ctx(run1).includes("Remembered project facts"));
  spawnSync("node", [SCRIPT, "--cwd", d, "--set", "test-command=npm test", "--source", "run1"]);
  const run2 = buildOutput("/reprompt add a logout button", {}, "run2", d);
  assert.ok(ctx(run2).includes("test-command: npm test"));
  const other = buildOutput("/reprompt add a logout button", {}, "run3", tmp());
  assert.ok(!ctx(other).includes("npm test"));
});

test("simultaneous saves from separate processes keep every fact", async () => {
  const d = tmp();
  const { spawn } = require("node:child_process");
  const run = (i) =>
    new Promise((resolve) => {
      const p = spawn(process.execPath, [SCRIPT, "--cwd", d, "--set", `fact${i}=value ${i}`], { stdio: "ignore" });
      p.on("exit", resolve);
    });
  await Promise.all(Array.from({ length: 12 }, (_, i) => run(i)));
  const keys = mem.loadFacts(d, {}).map((f) => f.key).sort();
  assert.strictEqual(keys.length, 12, `expected 12 facts, got ${keys.length}`);
  assert.deepStrictEqual(keys, Array.from({ length: 12 }, (_, i) => `fact${i}`).sort());
});
