#!/usr/bin/env node
"use strict";

/**
 * Task-type matcher for /reprompt. Reads a rough prompt, decides which kind of
 * task it is (bugfix, api, ui, security, refactor, testing, docs, research,
 * content, feature) and points to the matching file in references/. The
 * /reprompt hook passes that file to the model, which uses it as a checklist of
 * the details a good prompt of that kind needs. Code decides, not the model.
 *
 * Usage:  node template-match.js --text "fix the login crash" [--json]
 *         node template-match.js < prompt.txt
 * Env:    REPROMPT_TEMPLATES=0 turns the matching off in the hook.
 */

const fs = require("node:fs");
const path = require("node:path");

const MIN_SCORE = 2;

// Strong terms count 2, weak terms count 1. Each term is a regular expression
// source matched on word starts, so "vulnerab" covers vulnerability and vulnerable.
const TYPES = [
  {
    type: "bugfix",
    strong: ["bug", "crash", "exception", "stack ?trace", "traceback", "regression", "debug", "not working", "doesn'?t work", "broken", "segfault", "500 error"],
    weak: ["fix(?:e[sd]|ing)?", "error", "fail", "wrong", "issue", "stuck", "hang"],
  },
  {
    type: "security",
    strong: ["security", "vulnerab", "xss", "csrf", "sql injection", "injection", "owasp", "cve-", "harden", "penetration", "threat model", "exploit", "secrets? leak"],
    weak: ["auth", "permission", "encrypt", "token", "password", "audit", "sanitiz"],
  },
  {
    type: "testing",
    strong: ["unit tests?", "integration tests?", "e2e", "end-to-end", "test coverage", "test suite", "pytest", "jest", "vitest", "test cases?", "write tests?", "add tests?"],
    weak: ["tests?", "coverage", "mock", "assert"],
  },
  {
    type: "api",
    strong: ["api", "endpoints?", "rest", "graphql", "webhook", "openapi", "swagger", "http (?:get|post|put|delete)", "status codes?", "rate limit"],
    weak: ["routes?", "requests?", "responses?", "json", "payload", "server"],
  },
  {
    type: "ui",
    strong: ["ui", "frontend", "front-end", "components?", "css", "react", "vue", "tailwind", "responsive", "landing page", "web ?page", "web ?site", "layout", "button"],
    weak: ["page", "form", "modal", "style", "design", "dashboard", "screen"],
  },
  {
    type: "refactor",
    strong: ["refactor", "clean ?up", "restructure", "reorgani[sz]e", "tech(?:nical)? debt", "deduplicat", "simplify", "rewrite"],
    weak: ["rename", "duplicate", "messy", "split", "extract", "readab"],
  },
  {
    type: "docs",
    strong: ["documentation", "readme", "docstrings?", "tutorial", "changelog", "user guide", "api docs", "document the", "write docs"],
    weak: ["docs", "guide", "explain", "comments"],
  },
  {
    type: "research",
    strong: ["research", "compare", "comparison", "pros and cons", "literature", "survey", "investigate", "evaluate options", "trade-?offs?", "market"],
    weak: ["analy[sz]e", "analysis", "study", "summari[sz]e", "report", "options"],
  },
  {
    type: "content",
    strong: ["blog", "article", "newsletter", "social media", "essay", "cover letter", "caption", "press release", "marketing copy", "linkedin post", "tweet", "headline"],
    weak: ["post", "copy", "email", "write a", "draft", "tone", "story"],
  },
  {
    type: "feature",
    strong: ["new feature", "implement", "functionality", "build a", "build an", "add support", "support for"],
    weak: ["add", "create", "build", "feature", "option", "flag", "integrate"],
  },
];

// Ties go to the type that comes first here: the more specific kind of work wins.
const PRIORITY = TYPES.map((t) => t.type);

// Short plain words must end at a word boundary ("rest" must not match "restaurant").
function termRegex(term) {
  const tail = /^[a-z0-9]{1,4}$/.test(term) ? "s?(?![a-z0-9])" : "";
  return new RegExp(`(?:^|[^a-z0-9])${term}${tail}`, "i");
}

function scoreType(text, def) {
  let score = 0;
  const matched = [];
  for (const [terms, points] of [[def.strong, 2], [def.weak, 1]]) {
    for (const term of terms) {
      const hit = termRegex(term).exec(text);
      if (hit) {
        score += points;
        matched.push(hit[0].replace(/^[^a-z0-9]/i, "").toLowerCase());
      }
    }
  }
  return { type: def.type, score, matched };
}

function templatePath(type, referencesDir = path.join(__dirname, "..", "references")) {
  const file = path.join(referencesDir, `${type}-template.md`);
  return fs.existsSync(file) ? file : null;
}

/**
 * Returns { type, score, matched, runnerUp, path } or null when no type reaches
 * the minimum score or the template file is missing.
 */
function matchTemplate(prompt, options = {}) {
  const text = String(prompt || "");
  if (!text.trim()) return null;
  const ranked = TYPES.map((def) => scoreType(text, def))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || PRIORITY.indexOf(a.type) - PRIORITY.indexOf(b.type));
  const best = ranked[0];
  if (!best || best.score < MIN_SCORE) return null;
  const file = templatePath(best.type, options.referencesDir);
  if (!file) return null;
  const second = ranked[1];
  return {
    type: best.type,
    score: best.score,
    matched: best.matched,
    runnerUp: second ? { type: second.type, score: second.score } : null,
    path: file,
  };
}

function enabled(env = process.env) {
  return String(env.REPROMPT_TEMPLATES || "").trim() !== "0";
}

function readStdin() {
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function main(argv) {
  const textIdx = argv.indexOf("--text");
  const text = textIdx >= 0 ? argv[textIdx + 1] || "" : readStdin();
  const result = matchTemplate(text);
  if (argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } else if (!result) {
    process.stdout.write("No task type matched.\n");
  } else {
    process.stdout.write(`Task type: ${result.type} (score ${result.score}, matched: ${result.matched.join(", ")})\nTemplate: ${result.path}\n`);
  }
}

module.exports = { matchTemplate, templatePath, enabled, TYPES, MIN_SCORE };

if (require.main === module) main(process.argv.slice(2));
