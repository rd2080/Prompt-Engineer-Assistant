#!/usr/bin/env node
"use strict";

// Project context memory for /reprompt: stable project facts (stack, conventions,
// test command, audience, tone) kept in <project>/.reprompt/project-memory.json
// so later runs in the same project do not ask the same questions again.
// Never throws on a missing or corrupt file. REPROMPT_MEMORY=0 disables everything.

const fs = require("node:fs");
const path = require("node:path");
const { containsSecret } = require("./redact");

const MAX_FACTS = 40;
const MAX_VALUE = 300;

function disabled(env) {
  return String((env || process.env).REPROMPT_MEMORY || "") === "0";
}

function memoryPath(cwd) {
  return path.join(cwd || process.cwd(), ".reprompt", "project-memory.json");
}

function readRaw(cwd) {
  try {
    const data = JSON.parse(fs.readFileSync(memoryPath(cwd), "utf8"));
    if (data && Array.isArray(data.facts)) {
      return data.facts.filter(
        (f) => f && typeof f.key === "string" && typeof f.value === "string" && f.key && f.value,
      );
    }
  } catch {
    /* missing or corrupt: treat as empty */
  }
  return [];
}

function write(cwd, facts) {
  const file = memoryPath(cwd);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), facts }, null, 2)}\n`);
  fs.renameSync(tmp, file); // atomic: a reader never sees a half-written file
}

// Serialises read-modify-write so two runs saving at once cannot drop each other's fact.
// A lock older than 2 seconds is treated as left behind by a crashed run and removed.
function withLock(cwd, fn) {
  const lock = `${memoryPath(cwd)}.lock`;
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  let started = Date.now();
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      if (Date.now() - started > 2000) {
        // Stale: restart the wait, so a live lock taken after this is not removed on every retry.
        fs.rmSync(lock, { recursive: true, force: true });
        started = Date.now();
      } else {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      }
    }
  }
  try {
    return fn();
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

function loadFacts(cwd, env = process.env) {
  if (disabled(env)) return [];
  return readRaw(cwd);
}

function slug(key) {
  return String(key || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

// Returns { ok, reason? }. A new key past the 40-fact limit is refused.
function saveFact(cwd, key, value, source = "user", env = process.env) {
  if (disabled(env)) return { ok: false, reason: "disabled" };
  try {
    const k = slug(key);
    const v = String(value == null ? "" : value).trim().slice(0, MAX_VALUE);
    if (!k || !v) return { ok: false, reason: "empty key or value" };
    // A secret would be sent back to the model on every later run, so refuse it here.
    if (containsSecret(v) || containsSecret(`${k}=${v}`)) return { ok: false, reason: "value looks like a secret; not saved" };
    return withLock(cwd, () => {
      const facts = readRaw(cwd);
      const entry = { key: k, value: v, source: String(source || "user"), savedAt: new Date().toISOString() };
      const i = facts.findIndex((f) => f.key === k);
      if (i >= 0) facts[i] = entry;
      else if (facts.length >= MAX_FACTS) return { ok: false, reason: `limit of ${MAX_FACTS} facts reached` };
      else facts.push(entry);
      write(cwd, facts);
      return { ok: true };
    });
  } catch (e) {
    return { ok: false, reason: String(e && e.message) };
  }
}

function forgetFact(cwd, key) {
  try {
    const k = slug(key);
    return withLock(cwd, () => {
      const facts = readRaw(cwd);
      const next = facts.filter((f) => f.key !== k);
      if (next.length === facts.length) return false;
      write(cwd, next);
      return true;
    });
  } catch {
    return false;
  }
}

function clearFacts(cwd) {
  try {
    withLock(cwd, () => fs.rmSync(memoryPath(cwd), { force: true }));
    return true;
  } catch {
    return false;
  }
}

function formatForContext(facts) {
  return (facts || []).map((f) => `${f.key}: ${f.value}`).join("\n");
}

module.exports = { memoryPath, loadFacts, saveFact, forgetFact, clearFacts, formatForContext, MAX_FACTS, MAX_VALUE };

if (require.main === module) {
  const args = process.argv.slice(2);
  const get = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const cwd = get("--cwd") || process.cwd();
  try {
    if (args.includes("--list")) {
      const facts = loadFacts(cwd);
      process.stdout.write(facts.length ? `${formatForContext(facts)}\n` : "No remembered facts.\n");
    } else if (get("--set-stdin") !== undefined) {
      // Value comes from stdin, so it never passes through the shell (a quoted heredoc is safe).
      let value = "";
      try {
        value = fs.readFileSync(0, "utf8").replace(/\n$/, "");
      } catch {
        value = "";
      }
      const r = saveFact(cwd, get("--set-stdin"), value, get("--source") || "user");
      process.stdout.write(r.ok ? "Saved.\n" : `Not saved: ${r.reason}\n`);
    } else if (get("--set") !== undefined) {
      const kv = String(get("--set"));
      const eq = kv.indexOf("=");
      if (eq < 1) {
        process.stderr.write("Usage: --set key=value\n");
      } else {
        const r = saveFact(cwd, kv.slice(0, eq), kv.slice(eq + 1), get("--source") || "user");
        process.stdout.write(r.ok ? "Saved.\n" : `Not saved: ${r.reason}\n`);
      }
    } else if (get("--forget") !== undefined) {
      process.stdout.write(forgetFact(cwd, get("--forget")) ? "Forgotten.\n" : "No such fact.\n");
    } else if (args.includes("--clear")) {
      clearFacts(cwd);
      process.stdout.write("Cleared.\n");
    } else {
      process.stderr.write("Usage: project-memory.js --cwd <dir> --list | --set key=value | --forget key | --clear\n");
    }
  } catch {
    /* never throw */
  }
  process.exit(0);
}
