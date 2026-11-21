"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const PORT = Number(process.env.PORT) || 8765;

function get(server, url) {
  return new Promise((resolve, reject) => {
    const { port } = server.address();
    const req = http.request({ host: "127.0.0.1", port, path: url, headers: { Host: `127.0.0.1:${PORT}` } }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("a missing log is an empty page, not an error", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rp-dash-"));
  process.env.REPROMPT_LOG_PATH = path.join(dir, "missing.jsonl");
  delete require.cache[require.resolve("./serve")];
  const { server } = require("./serve");
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const r = await get(server, "/api/log");
    assert.equal(r.status, 200);
    assert.equal(r.body, "");
  } finally {
    server.close();
  }
});

test("an unreadable log is reported as an error, not shown as no runs", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rp-dash2-"));
  // A directory where the log should be: reading it fails with EISDIR, which is not "no runs yet".
  fs.mkdirSync(path.join(dir, "log.jsonl"));
  process.env.REPROMPT_LOG_PATH = path.join(dir, "log.jsonl");
  delete require.cache[require.resolve("./serve")];
  const { server } = require("./serve");
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const r = await get(server, "/api/log");
    assert.equal(r.status, 500);
    assert.match(r.body, /Could not read the log/);
  } finally {
    server.close();
  }
});

test("the summary cards are hidden by the hidden attribute in the page", () => {
  const html = fs.readFileSync(path.join(__dirname, "reprompt-dashboard.html"), "utf8");
  assert.match(html, /\.ins-grid\[hidden\]\s*\{\s*display:\s*none/);
});

test("importing the server does not start listening", () => {
  delete require.cache[require.resolve("./serve")];
  const { server } = require("./serve");
  assert.equal(server.listening, false);
});

test("keyboard users can reach the file picker, and table focus survives a refresh", () => {
  const html = fs.readFileSync(path.join(__dirname, "reprompt-dashboard.html"), "utf8");
  assert.doesNotMatch(html, /\.filebtn input \{ display: none; \}/, "the file input must not be display:none");
  assert.match(html, /\.filebtn input \{ position: absolute;/);
  assert.match(html, /renderRowsInner\(runs\)/);
  assert.match(html, /rows\[i\]\.focus\(\)/);
});
