"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { isPluginScriptFile } = require("./package-plugin");

const repoRoot = path.resolve(__dirname, "..");
const pluginRoot = path.join(repoRoot, "plugin");

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), "utf8"));
}

function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(fullPath) : [fullPath];
  });
}

test("plugin manifest matches package metadata and marketplace version", () => {
  const packageJson = readJson("package.json");
  const pluginJson = readJson("plugin/.claude-plugin/plugin.json");
  const marketplace = readJson(".claude-plugin/marketplace.json");

  assert.equal(pluginJson.name, "prompt-engineer-assistant");
  assert.equal(pluginJson.description, packageJson.description);
  assert.equal(pluginJson.version, packageJson.version);
  assert.deepEqual(pluginJson.author, { name: "Rajeev Daga" });
  assert.deepEqual(marketplace.owner, { name: "Rajeev Daga" });
  assert.equal(marketplace.name, "prompt-engineer-assistant");
  assert.equal(marketplace.plugins[0].name, "prompt-engineer-assistant");
  assert.equal(marketplace.plugins[0].source, "./plugin");
  assert.equal(marketplace.plugins[0].description, pluginJson.description);
  assert.equal(marketplace.plugins[0].version, pluginJson.version);
});

test("plugin registers the /reprompt hook plus the conversation capture, and leaves the ambient gate off", () => {
  const hooksJson = readJson("plugin/hooks/hooks.json");
  assert.deepEqual(Object.keys(hooksJson.hooks), ["UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop", "SessionEnd"]);
  assert.match(hooksJson.hooks.Stop.flatMap((e) => e.hooks.map((h) => h.command)).join(" "), /run-guard\.js/);
  const commands = hooksJson.hooks.UserPromptSubmit.flatMap((entry) => entry.hooks.map((hook) => hook.command));
  assert.equal(commands.length, 2);
  assert.match(commands[0], /reprompt-hook\.js/);
  assert.match(commands[1], /run-guard\.js/);
  assert.doesNotMatch(commands[0], /prompt-gate\.js/);
  // The run guard enforces the run-mode choice: it sees every tool call and the handoff answers.
  const guard = (event) => hooksJson.hooks[event].flatMap((entry) => entry.hooks.map((hook) => hook.command));
  assert.deepEqual(guard("PreToolUse"), [commands[1]]);
  assert.deepEqual(guard("PostToolUse"), [commands[1]]);
  assert.equal(hooksJson.hooks.PostToolUse[0].matcher, "AskUserQuestion|Bash");
  for (const event of ["Stop", "SessionEnd"]) {
    const cmds = hooksJson.hooks[event].flatMap((entry) => entry.hooks.map((hook) => hook.command));
    assert.ok(cmds.some((c) => /reprompt-capture\.js" --hook$/.test(c)), `${event} must keep the capture`);
  }
  assert.ok(fs.existsSync(path.join(pluginRoot, "skills/reprompter/scripts/reprompt-capture.js")));
  assert.ok(fs.existsSync(path.join(pluginRoot, "skills/reprompter/scripts/reprompt-hook.js")));
  assert.ok(fs.existsSync(path.join(pluginRoot, "skills/reprompter/scripts/reprompt-score.js")));
});

test("plugin skill is byte-identical to root SKILL.md", () => {
  const rootSkill = fs.readFileSync(path.join(repoRoot, "SKILL.md"));
  const pluginSkill = fs.readFileSync(path.join(pluginRoot, "skills/reprompter/SKILL.md"));

  assert.deepEqual(pluginSkill, rootSkill);
});

test("skill runs only on the explicit /reprompt command", () => {
  const skillPaths = [
    "SKILL.md",
    "plugin/skills/reprompter/SKILL.md",
  ];

  for (const skillPath of skillPaths) {
    const skill = fs.readFileSync(path.join(repoRoot, skillPath), "utf8");

    assert.match(skill, /^name:\s*reprompt$/m);
    assert.match(skill, /^disable-model-invocation:\s*true$/m);
    assert.match(skill, /Runs only when the user types the \/reprompt command/);
    assert.doesNotMatch(skill, /Use when:/);
    assert.doesNotMatch(skill, /multi-agent tasks, audits/);
    assert.doesNotMatch(skill, /Auto-detection: if task mentions 2\+ systems, "audit", or "parallel"/);
    assert.match(skill, /references\/legacy-modes\.md/);
  }
});

test("explicit /reprompt skill remains packaged when ambient hooks are off", () => {
  const pluginJson = readJson("plugin/.claude-plugin/plugin.json");
  const skillPath = path.join(pluginRoot, "skills/reprompter/SKILL.md");

  assert.equal(pluginJson.name, "prompt-engineer-assistant");
  assert.ok(fs.existsSync(skillPath));
  assert.match(fs.readFileSync(skillPath, "utf8"), /^name:\s*reprompt$/m);
});

test("plugin package includes the hook, scorer and logger", () => {
  for (const file of ["scorer.js", "reprompt-hook.js", "reprompt-score.js"]) {
    assert.ok(fs.existsSync(path.join(pluginRoot, "skills/reprompter/scripts", file)), file);
  }
});

test("plugin package excludes tests and packaging scripts", () => {
  const files = listFiles(pluginRoot).map((file) => path.relative(pluginRoot, file));

  assert.equal(files.some((file) => /\.test\.js$/.test(file)), false, "plugin contains test files");
  assert.equal(files.some((file) => /(^|\/)package-.*\.(?:sh|js)$/.test(file)), false, "plugin contains package scripts");
  assert.equal(files.some((file) => /(^|\/)check-.*\.sh$/.test(file)), false, "plugin contains check scripts");
});

test("plugin scripts exactly match the generator filter and exclude benchmark runners", () => {
  const rootScriptsDir = path.join(repoRoot, "scripts");
  const pluginScriptsDir = path.join(pluginRoot, "skills/reprompter/scripts");
  const expected = fs
    .readdirSync(rootScriptsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && isPluginScriptFile(path.join("scripts", entry.name), entry))
    .map((entry) => entry.name)
    .sort();
  const actual = fs
    .readdirSync(pluginScriptsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();

  assert.deepEqual(actual, expected);
  assert.equal(actual.filter((file) => /^run-.*-benchmark\.js$/.test(file)).length, 0);
});

test("generated plugin manifest directory contains only plugin.json", () => {
  const entries = fs.readdirSync(path.join(pluginRoot, ".claude-plugin")).sort();
  assert.deepEqual(entries, ["plugin.json"]);
});

test("generated /reprompt hook fires on /reprompt and stays silent otherwise", () => {
  const hook = path.join(pluginRoot, "skills/reprompter/scripts/reprompt-hook.js");
  const run = (prompt) =>
    spawnSync(process.execPath, [hook], {
      input: JSON.stringify({ session_id: "plugin-test", prompt }),
      encoding: "utf8",
      env: { ...process.env, REPROMPT_LOG: "0" },
    });

  const on = run("/reprompt build a crypto dashboard with coingecko data");
  assert.equal(on.status, 0);
  assert.match(on.stdout, /RE-PROMPT PROTOCOL START/);

  const off = run("build a crypto dashboard with coingecko data");
  assert.equal(off.status, 0);
  assert.equal(off.stdout, "");
});
