"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { redact } = require("./reprompt-capture");
const { appendEvent } = require("./reprompt-log");

// Realistic-looking but fake values, built at runtime so no scanner flags this file.
const stripeLive = ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dc"].join("_");
const googleKey = "AIza" + "SyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q";
const npmToken = "npm_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
const jwt = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiJ1c2VyMTIzNDU2In0", "abcdefghijklmnop"].join(".");

test("Stripe live keys are masked (underscore form)", () => {
  assert.ok(!redact(`key ${stripeLive}`).includes("4eC39"));
});

test("Google API keys, npm tokens and JWTs are masked", () => {
  assert.ok(!redact(googleKey).includes("SyA1b2"));
  assert.ok(!redact(npmToken).includes("a1B2c3"));
  assert.ok(!redact(`token ${jwt}`).includes("eyJzdWIi"));
});

test("a password inside a database URL is masked and the host is kept", () => {
  const out = redact("postgres://admin:S3cretPass99@db.internal:5432/app");
  assert.ok(!out.includes("S3cretPass99"));
  assert.match(out, /db\.internal:5432\/app/);
});

test("a Basic auth header is masked", () => {
  assert.equal(redact("Authorization: Basic dXNlcjpwYXNzd29yZA=="), "Authorization: Basic [redacted]");
});

test("ordinary text is left alone", () => {
  const text = "write a function that adds two numbers and tests it";
  assert.equal(redact(text), text);
});

test("the log file and folder are created owner-only", { skip: process.platform === "win32" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rp-perm-"));
  const file = path.join(dir, "sub", "reprompt-log.jsonl");
  const ok = appendEvent({ event: "test" }, { REPROMPT_LOG_PATH: file, REPROMPT_LOG: "1" });
  assert.equal(ok, true);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
});
