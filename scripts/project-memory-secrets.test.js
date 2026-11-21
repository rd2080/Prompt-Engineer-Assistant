"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { saveFact, loadFacts } = require("./project-memory");
const { containsSecret, redact } = require("./redact");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "rp-mem-"));
const fakeStripe = ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dc"].join("_");

test("project memory refuses a secret-shaped value and stores nothing", () => {
  const dir = tmp();
  const r = saveFact(dir, "stripe key", fakeStripe, "user", {});
  assert.equal(r.ok, false);
  assert.match(r.reason, /looks like a secret/);
  assert.equal(loadFacts(dir, {}).length, 0);
});

test("project memory still saves an ordinary convention", () => {
  const dir = tmp();
  const r = saveFact(dir, "test command", "npm run check", "user", {});
  assert.equal(r.ok, true);
  assert.equal(loadFacts(dir, {})[0].value, "npm run check");
});

test("compound key names are caught by the shared rules", () => {
  assert.equal(containsSecret("SECRET_KEY=django-insecure-abc123xyz789"), true);
  assert.equal(containsSecret("db_password: hunter2value"), true);
  assert.match(redact("SECRET_KEY=django-insecure-abc123xyz789"), /\[redacted\]/);
});

test("a truncated private key block is masked", () => {
  const out = redact("-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQ");
  assert.ok(!out.includes("MIIEvQ"));
  assert.match(out, /\[redacted private key\]/);
});

test("ordinary text is not flagged as a secret", () => {
  assert.equal(containsSecret("use the Stripe test dashboard to check the webhook"), false);
  assert.equal(containsSecret("write a poem about autumn"), false);
});
