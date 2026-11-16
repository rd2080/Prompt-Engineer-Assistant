"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { parseTeam, parseBuild, buildTeamContext, buildBuildContext, teamProfile } = require("./team-mode");
const { buildOutput } = require("./reprompt-hook");

test("parseTeam and parseBuild", () => {
  assert.deepEqual(parseTeam("--team x"), { arg: "x" });
  assert.deepEqual(parseTeam("--team"), { arg: "" });
  assert.equal(parseTeam("--teams x"), null);
  assert.deepEqual(parseBuild("--build a game"), { arg: "a game" });
  assert.equal(parseBuild("--builder x"), null);
  assert.equal(parseBuild("build a game"), null);
});

test("team mode context has the rules, an existing reference file and the run id", () => {
  const out = buildOutput("/reprompt --team audit every API route and write a report", {}, "run-t1", "/tmp");
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.ok(ctx.startsWith("RE-PROMPT PROTOCOL START"));
  assert.match(ctx, /TEAM MODE/);
  assert.match(ctx, /run-t1/);
  assert.match(ctx, /Agent, Owns, Output, Check/);
  assert.match(ctx, /Never start the team yourself/);
  assert.ok(out.systemMessage);
  const file = /Read (\S+) and /.exec(ctx)[1];
  assert.ok(fs.existsSync(file), file);
});

test("team profile follows the words in the request, with a general fallback", () => {
  assert.equal(teamProfile("plan a product launch campaign").name, "marketing");
  assert.equal(teamProfile("refactor the backend").name, "engineering");
  assert.equal(teamProfile("investigate the latency incident").name, "ops");
  assert.equal(teamProfile("compare three vector databases").name, "research");
  assert.equal(teamProfile("plan my week").name, "general");
  assert.ok(fs.existsSync(teamProfile("plan my week").file));
});

test("build mode context has the done-list rule, the interview file and no auto-start", () => {
  const out = buildOutput("/reprompt --build a habit tracker app", {}, "run-b1", "/tmp");
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.match(ctx, /BUILD MODE/);
  assert.match(ctx, /run-b1/);
  assert.match(ctx, /done-list of 5 to 8/);
  assert.match(ctx, /Never start building yourself/);
  assert.ok(fs.existsSync(/Read (\S+) once/.exec(ctx)[1]));
});

test("empty text after --team or --build asks for the task", () => {
  assert.match(buildTeamContext("", 7, "r").hookSpecificOutput.additionalContext, /no text/);
  assert.match(buildBuildContext("", 7, "r").hookSpecificOutput.additionalContext, /no text/);
});

test("reference material in the request is flagged by the hook", () => {
  const yes = [
    "build a skill recommender, copy the existing solutions already in the marketplace",
    "write a README based on these examples",
    "make a landing page following the reference design",
  ];
  for (const p of yes) {
    const ctx = buildOutput(`/reprompt ${p}`, {}, "r", "/tmp").hookSpecificOutput.additionalContext;
    assert.match(ctx, /Reference material detected/, p);
  }
  const ctx = buildOutput("/reprompt write an email to my boss about Friday", {}, "r", "/tmp").hookSpecificOutput.additionalContext;
  assert.doesNotMatch(ctx, /Reference material detected/);
});
