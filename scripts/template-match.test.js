"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { matchTemplate, templatePath, TYPES } = require("./template-match");
const { buildOutput } = require("./reprompt-hook");

const CASES = [
  ["fix the bug where the app crashes on login with a stack trace", "bugfix"],
  ["write a POST endpoint for orders that returns the right status codes", "api"],
  ["build a responsive landing page with a React component and CSS", "ui"],
  ["audit the login flow for XSS and CSRF vulnerabilities", "security"],
  ["refactor the billing module and clean up the duplicate code", "refactor"],
  ["write unit tests for the parser with pytest and improve test coverage", "testing"],
  ["write documentation and a README for the install steps", "docs"],
  ["research and compare Postgres and MySQL, list the pros and cons", "research"],
  ["write a blog article and a newsletter about our launch", "content"],
  ["implement new feature: export results, add support for CSV", "feature"],
];

test("every task type has a template file", () => {
  for (const def of TYPES) assert.ok(templatePath(def.type), `${def.type} template missing`);
});

test("clear prompts match the right task type and template file", () => {
  for (const [prompt, type] of CASES) {
    const m = matchTemplate(prompt);
    assert.ok(m, prompt);
    assert.equal(m.type, type, prompt);
    assert.ok(fs.existsSync(m.path), m.path);
    assert.ok(m.path.endsWith(`${type}-template.md`));
  }
});

test("bugfix and api prompts pick bugfix and api templates", () => {
  assert.equal(matchTemplate("fix the bug").type, "bugfix");
  assert.equal(matchTemplate("add a REST endpoint to list users").type, "api");
});

test("vague or unrelated prompts match nothing", () => {
  for (const p of ["", "   ", "make it better", "classify my support tickets", undefined]) {
    assert.equal(matchTemplate(p), null, JSON.stringify(p));
  }
});

test("short words need a word boundary", () => {
  assert.equal(matchTemplate("book a table at the restaurant"), null);
  assert.equal(matchTemplate("refactor the restaurant module").type, "refactor");
});

test("hook adds the task type and template path, and can be turned off", () => {
  const out = buildOutput("/reprompt fix the bug where login crashes with an error", {});
  assert.match(out.systemMessage, /Task type: bugfix/);
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.match(ctx, /Task type \(matched by script\): bugfix/);
  assert.match(ctx, /bugfix-template\.md/);
  assert.match(ctx, /no XML/);

  const off = buildOutput("/reprompt fix the bug where login crashes with an error", { REPROMPT_TEMPLATES: "0" });
  assert.doesNotMatch(off.hookSpecificOutput.additionalContext, /Template file/);
  assert.doesNotMatch(off.systemMessage, /Task type/);
});

test("hook adds nothing for a prompt with no task type", () => {
  const out = buildOutput("/reprompt make it better", {});
  assert.doesNotMatch(out.hookSpecificOutput.additionalContext, /Template file/);
});
