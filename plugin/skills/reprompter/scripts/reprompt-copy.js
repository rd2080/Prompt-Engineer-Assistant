#!/usr/bin/env node
"use strict";

// Copies the final /reprompt prompt (read from stdin) to the system clipboard.
// No dependencies. copyToClipboard takes injectable platform and spawn so tests
// never touch the real clipboard.

const childProcess = require("node:child_process");
const fs = require("node:fs");

const MAX_CHARS = 200000;

function toolsFor(platform) {
  if (platform === "darwin") return [{ cmd: "pbcopy", args: [] }];
  if (platform === "win32") return [{ cmd: "clip", args: [] }];
  return [
    { cmd: "wl-copy", args: [] },
    { cmd: "xclip", args: ["-selection", "clipboard"] },
    { cmd: "xsel", args: ["--clipboard", "--input"] },
  ];
}

function checkText(text) {
  if (typeof text !== "string" || text.trim() === "") return "Nothing to copy: the prompt text is empty.";
  if (text.length > MAX_CHARS) return `The prompt is too long to copy (${text.length} characters, limit ${MAX_CHARS}).`;
  return null;
}

function copyToClipboard(text, { platform = process.platform, spawn = childProcess.spawnSync } = {}) {
  const problem = checkText(text);
  if (problem) return { ok: false, tool: null, error: problem };
  const tools = toolsFor(platform);
  let lastError = null;
  for (const { cmd, args } of tools) {
    let res;
    try {
      res = spawn(cmd, args, { input: text, encoding: "utf8" });
    } catch (err) {
      if (err && err.code === "ENOENT") continue;
      lastError = err.message;
      continue;
    }
    if (res && res.error) {
      if (res.error.code === "ENOENT") continue; // not installed, try the next one
      lastError = res.error.message;
      continue;
    }
    if (res && res.status === 0) return { ok: true, tool: cmd, error: null };
    lastError = `${cmd} exited with status ${res && res.status}${res && res.stderr ? `: ${String(res.stderr).trim()}` : ""}`;
  }
  const names = tools.map((t) => t.cmd).join(", ");
  return { ok: false, tool: null, error: lastError || `No clipboard tool found. Install one of: ${names}.` };
}

function main() {
  let text = "";
  try {
    text = fs.readFileSync(0, "utf8");
  } catch (_) {
    text = "";
  }
  if (process.argv.includes("--print-only")) {
    const problem = checkText(text);
    if (problem) {
      console.error(problem);
      process.exit(1);
    }
    process.stdout.write(text);
    return;
  }
  const result = copyToClipboard(text);
  if (!result.ok) {
    console.error(`Could not copy to the clipboard: ${result.error}`);
    process.exit(1);
  }
  console.log(`Copied ${text.length} characters to the clipboard.`);
}

if (require.main === module) main();

module.exports = { copyToClipboard, MAX_CHARS };
