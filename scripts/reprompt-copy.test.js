"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { copyToClipboard, MAX_CHARS } = require("./reprompt-copy");

// Fake spawn: `present` lists the tools that exist; records every call.
function fake(present, status = 0) {
  const calls = [];
  const spawn = (cmd, args, opts) => {
    calls.push({ cmd, args, input: opts.input });
    if (!present.includes(cmd)) return { error: Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }) };
    return { status, stderr: status ? "boom" : "" };
  };
  return { spawn, calls };
}

test("macOS uses pbcopy and passes the text on stdin", () => {
  const f = fake(["pbcopy"]);
  const r = copyToClipboard("hello", { platform: "darwin", spawn: f.spawn });
  assert.deepEqual(r, { ok: true, tool: "pbcopy", error: null });
  assert.equal(f.calls[0].input, "hello");
});

test("Windows uses clip", () => {
  const r = copyToClipboard("hello", { platform: "win32", spawn: fake(["clip"]).spawn });
  assert.equal(r.tool, "clip");
});

test("Linux tries wl-copy, then xclip, then xsel", () => {
  let f = fake(["wl-copy", "xclip", "xsel"]);
  assert.equal(copyToClipboard("x", { platform: "linux", spawn: f.spawn }).tool, "wl-copy");
  f = fake(["xclip", "xsel"]);
  const r = copyToClipboard("x", { platform: "linux", spawn: f.spawn });
  assert.equal(r.tool, "xclip");
  assert.deepEqual(f.calls.map((c) => c.cmd), ["wl-copy", "xclip"]);
  assert.deepEqual(f.calls[1].args, ["-selection", "clipboard"]);
  f = fake(["xsel"]);
  const r2 = copyToClipboard("x", { platform: "linux", spawn: f.spawn });
  assert.equal(r2.tool, "xsel");
  assert.deepEqual(f.calls[2].args, ["--clipboard", "--input"]);
});

test("empty and oversize text are refused without spawning", () => {
  const f = fake(["pbcopy"]);
  assert.equal(copyToClipboard("  \n", { platform: "darwin", spawn: f.spawn }).ok, false);
  const big = copyToClipboard("a".repeat(MAX_CHARS + 1), { platform: "darwin", spawn: f.spawn });
  assert.equal(big.ok, false);
  assert.match(big.error, /too long/);
  assert.equal(copyToClipboard("a".repeat(MAX_CHARS), { platform: "darwin", spawn: f.spawn }).ok, true);
  assert.equal(f.calls.length, 1);
});

test("no tool installed gives a clear error", () => {
  const r = copyToClipboard("x", { platform: "linux", spawn: fake([]).spawn });
  assert.equal(r.ok, false);
  assert.match(r.error, /No clipboard tool found.*wl-copy, xclip, xsel/);
});

test("a tool that fails reports its status", () => {
  const r = copyToClipboard("x", { platform: "darwin", spawn: fake(["pbcopy"], 1).spawn });
  assert.equal(r.ok, false);
  assert.match(r.error, /pbcopy exited with status 1: boom/);
});

test("CLI --print-only echoes stdin and refuses empty input cleanly", () => {
  const script = path.join(__dirname, "reprompt-copy.js");
  const ok = spawnSync(process.execPath, [script, "--print-only"], { input: "line one\nline two\n", encoding: "utf8" });
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout, "line one\nline two\n");
  const empty = spawnSync(process.execPath, [script, "--print-only"], { input: "", encoding: "utf8" });
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /empty/);
  assert.doesNotMatch(empty.stderr, /at .*\.js:\d+/);
});

test("SKILL.md offers the four handoff choices, the copy script and its allowed-tools entry", () => {
  const skill = fs.readFileSync(path.join(__dirname, "..", "SKILL.md"), "utf8");
  const frontmatter = skill.split("---")[1];
  assert.match(frontmatter, /allowed-tools:.*Bash\(node \*reprompt-copy\.js\*\)/);
  for (const choice of ["Run it now", "Copy to clipboard", "Adjust it", "Done"]) {
    assert.ok(skill.includes(`"${choice}"`), choice);
  }
  assert.match(skill, /"What next\?"/);
  assert.match(skill, /scripts\/reprompt-copy\.js/);
  assert.match(skill, /Never copy or run anything the user did not choose/);
  assert.match(skill, /"Never run the task" \(step 2\) applies until the user picks "Run it now"/);
});
