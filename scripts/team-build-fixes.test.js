"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { buildTeamContext, buildBuildContext, teamProfile } = require("./team-mode");
const { buildOutput } = require("./reprompt-hook");

const REFS = path.join(__dirname, "..", "references");

test("team and build modes carry the script score, not one the model invents", () => {
  const team = buildTeamContext("build a small blog with three agents", 7, "r1").hookSpecificOutput.additionalContext;
  const build = buildBuildContext("a todo app with tests", 7, "r2").hookSpecificOutput.additionalContext;
  assert.match(team, /Prompt score \(computed by script, not by the model\): \d+(\.\d+)?\/10/);
  assert.match(build, /Prompt score \(computed by script, not by the model\): \d+(\.\d+)?\/10/);
});

test("a mixed request routes to the profile with the most matching words", () => {
  assert.equal(teamProfile("launch the backend API for the new feature").name, "engineering");
  assert.equal(teamProfile("launch a campaign to grow the audience").name, "marketing");
  assert.equal(teamProfile("write a poem").name, "general");
});

test("the team hook and the team templates agree on 2 to 5 agents", () => {
  const hook = buildTeamContext("build a blog", 7, "r3").hookSpecificOutput.additionalContext;
  assert.match(hook, /Use 2 to 5 agents/);
  assert.doesNotMatch(hook, /2 to 6/);
  assert.doesNotMatch(fs.readFileSync(path.join(REFS, "repromptverse-template.md"), "utf8"), /2-6 agents/);
});

test("build mode defers its questions to the protocol rounds, not a fixed cap of four", () => {
  const build = buildBuildContext("a todo app", 7, "r4").hookSpecificOutput.additionalContext;
  assert.doesNotMatch(build, /at most four/);
  assert.match(build, /protocol's question rounds/);
});

test("the workflow command uses an absolute script path, so it works outside the plugin folder", () => {
  const { buildWorkflowContext } = require("./workflow-mode");
  const ctx = buildWorkflowContext("compare three parsers in parallel", 7, "r5").hookSpecificOutput.additionalContext;
  assert.ok(ctx.includes(path.join(__dirname, "workflow-command.js")), "expected the absolute script path");
});

test("the reference templates write to the project, not to /tmp", () => {
  const skipped = new Set(["legacy-modes.md"]);
  for (const f of fs.readdirSync(REFS)) {
    if (!f.endsWith(".md") || skipped.has(f)) continue;
    const text = fs.readFileSync(path.join(REFS, f), "utf8");
    assert.doesNotMatch(text, /\/tmp\/rpt-/, `${f} still writes to /tmp`);
  }
});

test("the hook still returns the run-mode line for team mode", () => {
  const ctx = buildOutput("/reprompt --team build a blog with three agents", {}, "r6").hookSpecificOutput.additionalContext;
  assert.match(ctx, /Run mode \(required: after the user picks Run it now/);
});
