"use strict";
// Guard: every scripts/*.test.js must be run by some npm script. Without this,
// a new test file can exist and never run (seven did, until this guard).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const wired = JSON.stringify(pkg.scripts);

test("every scripts/*.test.js is run by some npm script", () => {
  const files = fs.readdirSync(__dirname).filter((f) => f.endsWith(".test.js"));
  const unwired = files.filter((f) => !wired.includes(`scripts/${f}`));
  assert.deepEqual(unwired, [], `test files no npm script runs: ${unwired.join(", ")}`);
});

test("every npm test script points at a file that exists", () => {
  const missing = [];
  for (const [name, cmd] of Object.entries(pkg.scripts)) {
    if (!name.startsWith("test:")) continue;
    for (const m of String(cmd).matchAll(/scripts\/[\w.-]+\.test\.js/g)) {
      if (!fs.existsSync(path.join(root, m[0]))) missing.push(`${name}: ${m[0]}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("developer validators are not shipped inside the installed plugin", () => {
  const pluginScripts = path.join(root, "plugin", "skills", "reprompter", "scripts");
  if (!fs.existsSync(pluginScripts)) return;
  const shipped = fs.readdirSync(pluginScripts).filter((f) => /^validate-/.test(f));
  assert.deepEqual(shipped, [], `validators leaked into the plugin: ${shipped.join(", ")}`);
});

test("CONTRIBUTING names only scripts that exist", () => {
  const text = fs.readFileSync(path.join(root, "CONTRIBUTING.md"), "utf8");
  const missing = [];
  for (const m of text.matchAll(/`((?:scripts|dashboard|references)\/[\w./-]+)`/g)) {
    if (!fs.existsSync(path.join(root, m[1]))) missing.push(m[1]);
  }
  assert.deepEqual(missing, []);
});

test("team briefs ask for a done-list, and the skill says the run check is required", () => {
  const { buildTeamContext } = require("./team-mode");
  const ctx = buildTeamContext("build a small blog with three agents", 7, "r9").hookSpecificOutput.additionalContext;
  assert.match(ctx, /## Done list/);
  const skill = fs.readFileSync(path.join(root, "SKILL.md"), "utf8");
  assert.match(skill, /The run check is required/);
});

test("the README documents the headless run and it names a real plugin folder", () => {
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
  assert.match(readme, /## Running it without a chat window/);
  assert.match(readme, /--plugin-dir \.\/plugin/);
  assert.ok(fs.existsSync(path.join(root, "plugin")));
});

test("the pre-commit hook exists, is executable, and regenerates the plugin", () => {
  const hook = path.join(root, ".githooks", "pre-commit");
  assert.ok(fs.existsSync(hook), "missing .githooks/pre-commit");
  assert.ok(fs.statSync(hook).mode & 0o111, "pre-commit must be executable");
  assert.match(fs.readFileSync(hook, "utf8"), /npm run -s package:plugin/);
});
