#!/usr/bin/env node
"use strict";

/**
 * Serves the /reprompt dashboard on this machine, with the live run log.
 *
 *   npm run dashboard            then open http://127.0.0.1:8765
 *
 * The page re-reads ~/.reprompter/reprompt-log.jsonl every few seconds, so runs
 * from any project (wherever the plugin is installed) appear without reloading.
 * Listens on 127.0.0.1 only and accepts only localhost Host headers, so other
 * machines and web pages cannot read the log through it. Nothing is written.
 *
 * Env: PORT (default 8765), REPROMPT_LOG_PATH (log file, as for reprompt-log.js)
 */

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { logPath } = require("../scripts/reprompt-log");

const PORT = Number(process.env.PORT) || 8765;
const HOST = "127.0.0.1";
const PAGE = path.join(__dirname, "reprompt-dashboard.html");

function allowedHost(header) {
  return header === `${HOST}:${PORT}` || header === `localhost:${PORT}`;
}

function send(res, status, type, body) {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(body);
}

const server = http.createServer((req, res) => {
  if (!allowedHost(req.headers.host)) return send(res, 403, "text/plain; charset=utf-8", "Forbidden\n");
  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "text/plain; charset=utf-8", "Only GET\n");
  const url = new URL(req.url, `http://${HOST}`);
  if (url.pathname === "/" || url.pathname === "/index.html") {
    return send(res, 200, "text/html; charset=utf-8", fs.readFileSync(PAGE));
  }
  if (url.pathname === "/api/log") {
    let text = "";
    try {
      text = fs.readFileSync(logPath(), "utf8");
    } catch (err) {
      // Only a missing log is "no runs yet". Any other error (permissions, a bad path) is shown, not hidden.
      if (!err || err.code !== "ENOENT") {
        return send(res, 500, "text/plain; charset=utf-8", `Could not read the log (${err && err.code ? err.code : "error"}). Check its permissions.\n`);
      }
      text = "";
    }
    return send(res, 200, "text/plain; charset=utf-8", text);
  }
  return send(res, 404, "text/plain; charset=utf-8", "Not found\n");
});

// Only listen when run directly, so tests can import this file without starting a server.
if (require.main === module) {
  server.on("error", (err) => {
    const why = err.code === "EADDRINUSE" ? `port ${PORT} is already in use; set PORT to another number` : err.message;
    process.stderr.write(`Reprompt dashboard could not start: ${why}\n`);
    process.exit(1);
  });
  server.listen(PORT, HOST, () => {
    process.stdout.write(`Reprompt dashboard: http://${HOST}:${PORT}\nReading ${logPath()}\nCtrl+C to stop.\n`);
  });
}

module.exports = { allowedHost, server };
