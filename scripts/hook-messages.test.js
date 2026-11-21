"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const HOOK = path.join(__dirname, "reprompt-hook.js");

function runHook(stdin, logFile) {
  const r = spawnSync(process.execPath, [HOOK], {
    input: stdin,
    encoding: "utf8",
    env: { ...process.env, REPROMPT_LOG_PATH: logFile, REPROMPT_LOG: "1", REPROMPT_MEMORY: "0" },
  });
  return { status: r.status, out: r.stdout.trim() ? JSON.parse(r.stdout.trim()) : null };
}

test("the first logged run says where the log is; later runs do not repeat it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rp-first-"));
  const log = path.join(dir, "reprompt-log.jsonl");
  const payload = JSON.stringify({ prompt: "/reprompt write a welcome email for my bakery", session_id: "s1", cwd: dir });
  const first = runHook(payload, log);
  assert.equal(first.status, 0);
  assert.match(first.out.systemMessage, /saved on this computer in .*reprompt-log\.jsonl/);
  assert.match(first.out.systemMessage, /REPROMPT_LOG=0/);
  const second = runHook(payload, log);
  assert.doesNotMatch(second.out.systemMessage || "", /saved on this computer/);
});

test("an unreadable hook input shows a visible error message, not silence", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rp-err-"));
  const r = runHook("this is not json", path.join(dir, "log.jsonl"));
  assert.equal(r.status, 0, "the hook must still exit 0 so the prompt is not blocked");
  assert.match(r.out.systemMessage, /could not start/);
});

test("the first screen gives a plain starting point and plain missing parts, not only dimension names", () => {
  const { buildOutput } = require("./reprompt-hook");
  const ctx = buildOutput("/reprompt write a welcome email for my bakery", {}, "r-plain").hookSpecificOutput.additionalContext;
  assert.match(ctx, /Starting point: \d+(\.\d+)? out of 10\./);
  assert.match(ctx, /Still missing: /);
  assert.match(ctx, /how you will know it worked|limits and things to avoid|the steps to get there|concrete details|clear sections|saying clearly/);
});
