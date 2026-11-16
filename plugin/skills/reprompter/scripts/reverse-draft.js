#!/usr/bin/env node
"use strict";

/**
 * Reverse mode for /reprompt: `/reprompt --from <file or text>`.
 * Takes an existing output (a file path or pasted text), works out its task
 * type, structure and tone with reverse-engineer.js, and writes a starting
 * prompt in the plain /reprompt sections. The hook scores that draft and hands
 * it to Claude, which then asks what the example cannot tell it (the new
 * subject) and finishes the normal /reprompt flow.
 *
 * Usage:  node reverse-draft.js --from path/to/output.md
 *         node reverse-draft.js < output.txt
 */

const fs = require("node:fs");
const { reverseEngineer } = require("./reverse-engineer");

const MAX_CHARS = 20000;
const FROM = /^--from(?:\s+([\s\S]*))?$/;

function bullets(list) {
  return (list || []).map((item) => `- ${String(item).replace(/^[-*]\s*/, "")}`).join("\n");
}

// Plain /reprompt sections, no XML and no placeholders.
function draftFromOutput(text) {
  const result = reverseEngineer(text);
  if (result.error) return { error: result.error };
  const p = result.prompt;
  const sections = (result.analysis.structure.sectionNames || []).slice(0, 8);
  const type = result.analysis.taskType.type.replace(/-/g, " ");
  const draft = [
    "## Role",
    "",
    `You are acting as: ${p.role}.`,
    "",
    "## Task",
    "",
    `${p.task} Follow the pattern of the example output, but write new content.`,
    "",
    "1. Study the structure, tone and length of the example output.",
    "2. Write the new output in the same pattern.",
    "3. Check the result against the list at the end.",
    "",
    "## Why this matters",
    "",
    p.motivation,
    "",
    "## Rules",
    "",
    bullets([...p.requirements, ...p.constraints]),
    "",
    "## Output format",
    "",
    p.outputFormat,
    "",
    "## How to check it works",
    "",
    bullets([...p.successCriteria, ...(sections.length ? [`The output has the same sections as the example: ${sections.join(", ")}.`] : []), "The output is shorter than or equal to the example in length."]),
  ].join("\n");
  return { draft, taskType: type, confidence: result.analysis.taskType.confidence, template: result.templateId };
}

// The text after --from is a readable file path or the example text itself.
function readSource(arg) {
  const raw = String(arg || "").trim();
  if (!raw) return { error: "Nothing came after --from. Give a file path or paste the example output." };
  const unquoted = raw.replace(/^["']|["']$/g, "");
  if (!/[\n]/.test(unquoted) && unquoted.length < 1024) {
    try {
      if (fs.statSync(unquoted).isFile()) {
        const text = fs.readFileSync(unquoted, "utf8");
        return { text: text.slice(0, MAX_CHARS), source: unquoted, truncated: text.length > MAX_CHARS };
      }
    } catch {
      /* not a file: treat it as pasted text */
    }
    if (/^[\w./~-]+\.(md|txt|json|html|csv|py|js|ts)$/i.test(unquoted)) {
      return { error: `Could not read the file ${unquoted}. Check the path, or paste the text instead.` };
    }
  }
  return { text: raw.slice(0, MAX_CHARS), source: "pasted text", truncated: raw.length > MAX_CHARS };
}

function parseFrom(request) {
  const m = FROM.exec(String(request || "").trim());
  return m ? { arg: m[1] || "" } : null;
}

module.exports = { draftFromOutput, readSource, parseFrom };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf("--from");
  const src = i >= 0 ? readSource(argv.slice(i + 1).join(" ")) : { text: fs.readFileSync(0, "utf8") };
  const out = src.error ? src : draftFromOutput(src.text);
  process.stdout.write(out.error ? `${out.error}\n` : `${out.draft}\n`);
}
