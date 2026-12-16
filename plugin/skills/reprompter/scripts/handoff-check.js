#!/usr/bin/env node
"use strict";

// Stop hook: makes Claude ask the "What next?" form after a delivered /reprompt prompt.
// If the reply delivered a prompt ("Before you use this") but no "What next?" question
// followed, the hook sends Claude back once to ask it. The user only sees the form; no
// error or warning is shown. A second stop (stop_hook_active) is always allowed, so a
// model that still skips the form can never loop forever.

const fs = require("node:fs");

const DELIVERED = /Before you use this|## Role[\s\S]*## Task/;
const HANDOFF = /What next\?/;

const REASON =
  'Ask the handoff now, with nothing before it: call AskUserQuestion with the question "What next?" and the choices "Run it now", "Copy to clipboard", "Adjust it" and "Done". If AskUserQuestion is unavailable, ask the same question in plain words with the same four choices.';

// The text blocks and tool calls of one transcript message.
function parts(entry) {
  const content = entry && entry.message ? entry.message.content : null;
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? content : [];
}

// Messages from the current turn: everything after the last user message that has text.
function currentTurn(entries) {
  let start = 0;
  entries.forEach((e, i) => {
    if (e.type === "user" && parts(e).some((b) => b.type === "text" && b.text)) start = i + 1;
  });
  return entries.slice(start).filter((e) => e.type === "assistant");
}

// True when the turn delivered a prompt (the "Before you use this" section or the plain prompt sections)
// and then asked (or wrote) the What next question.
function handoffMissing(entries) {
  const turn = currentTurn(entries);
  let delivered = false;
  let asked = false;
  for (const e of turn) {
    for (const b of parts(e)) {
      if (b.type === "text" && DELIVERED.test(b.text || "")) delivered = true;
      if (delivered && b.type === "text" && HANDOFF.test(b.text || "")) asked = true;
      if (delivered && b.type === "tool_use" && b.name === "AskUserQuestion" && JSON.stringify(b.input || {}).includes("What next")) asked = true;
    }
  }
  return delivered && !asked;
}

function readEntries(file) {
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

// Stop hook decision: a block with the reason, or nothing.
function handoffDecision(input) {
  if (input.stop_hook_active) return null;
  if (!input.transcript_path || !fs.existsSync(input.transcript_path)) return null;
  return handoffMissing(readEntries(input.transcript_path)) ? { decision: "block", reason: REASON } : null;
}

function main() {
  let input;
  try {
    input = JSON.parse(fs.readFileSync(0, "utf8"));
  } catch {
    return;
  }
  if (!input || typeof input !== "object") return;
  try {
    const d = handoffDecision(input);
    if (d) process.stdout.write(`${JSON.stringify(d)}\n`);
  } catch {
    /* never block on an unreadable transcript */
  }
}

if (require.main === module) main();

module.exports = { handoffDecision, handoffMissing, currentTurn, REASON };
