"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawn } = require("node:child_process");

const PORT = 8790 + Math.floor(Math.random() * 500);

function get(pathname, headers = {}, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: PORT, path: pathname, method, headers }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode, type: res.headers["content-type"], body, cache: res.headers["cache-control"] }));
    });
    req.on("error", reject);
    req.end();
  });
}

function start(logFile) {
  const child = spawn(process.execPath, [path.join(__dirname, "serve.js")], {
    env: { ...process.env, PORT: String(PORT), REPROMPT_LOG_PATH: logFile },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return new Promise((resolve, reject) => {
    child.stdout.on("data", (d) => {
      if (String(d).includes("Ctrl+C")) resolve(child);
    });
    child.on("error", reject);
    child.on("exit", (code) => reject(new Error(`server exited ${code}`)));
  });
}

test("serves the dashboard page, the live log, and nothing else", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rpt-dash-"));
  const log = path.join(dir, "log.jsonl");
  fs.writeFileSync(log, '{"type":"start","runId":"a1","prompt":"first","ts":"2026-11-16T10:00:00Z"}\n');
  const child = await start(log);
  try {
    const page = await get("/");
    assert.equal(page.status, 200);
    assert.match(page.type, /text\/html/);
    assert.match(page.body, /Reprompt Runs/);

    const api = await get("/api/log");
    assert.equal(api.status, 200);
    assert.match(api.body, /"runId":"a1"/);
    assert.equal(api.cache, "no-store", "log must not be cached, so new runs show up");

    // A run appended after the server started is served on the next request.
    fs.appendFileSync(log, '{"type":"start","runId":"b2","prompt":"second","ts":"2026-11-16T11:00:00Z"}\n');
    assert.match((await get("/api/log")).body, /"runId":"b2"/);

    assert.equal((await get("/api/log", { Host: "evil.example" })).status, 403, "foreign Host header is refused");
    assert.equal((await get("/api/log", {}, "POST")).status, 405, "only GET");
    assert.equal((await get("/nope")).status, 404);
  } finally {
    child.kill();
  }
});

test("a missing log is an empty list, not an error", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rpt-dash-"));
  const child = await start(path.join(dir, "missing.jsonl"));
  try {
    const api = await get("/api/log");
    assert.equal(api.status, 200);
    assert.equal(api.body, "");
  } finally {
    child.kill();
  }
});
