#!/usr/bin/env node
"use strict";

/**
 * Team and Build modes for /reprompt.
 *   /reprompt --team <text>   the finished prompt is a brief for several agents
 *   /reprompt --build <text>  the finished prompt builds a whole app, game, site or document
 * Both keep the normal /reprompt protocol (script score, questions, technique,
 * plain sections). The hook only adds the extra rules and points at the matching
 * reference file, which the model reads once as a checklist.
 */

const fs = require("node:fs");
const path = require("node:path");
const { evaluate } = require("./reprompt-score");

const REFERENCES = path.join(__dirname, "..", "references");
const TEAM = /^--team(?:\s+([\s\S]*))?$/;
const BUILD = /^--build(?:\s+([\s\S]*))?$/;

function parseTeam(request) {
  const m = TEAM.exec(String(request || "").trim());
  return m ? { arg: (m[1] || "").trim() } : null;
}

function parseBuild(request) {
  const m = BUILD.exec(String(request || "").trim());
  return m ? { arg: (m[1] || "").trim() } : null;
}

// Picks the domain profile for a team brief, by words in the request.
const PROFILES = [
  ["marketing", "marketing-swarm-template.md", /\b(campaign|launch|growth|seo|content calendar|funnel|marketing|audience)\b/i],
  ["engineering", "engineering-swarm-template.md", /\b(architecture|feature|refactor|migration|test coverage|api|backend|frontend|bug|code)\b/i],
  ["ops", "ops-swarm-template.md", /\b(incident|uptime|gateway|latency|cron|slo|health|deploy|infra)\b/i],
  ["research", "research-swarm-template.md", /\b(benchmark|compare|tradeoff|analysis|research|survey|literature)\b/i],
];

// Picks the profile with the most keyword hits. Ties go to the earlier profile in PROFILES.
function teamProfile(text) {
  let best = null;
  for (const [name, file, re] of PROFILES) {
    const hits = (String(text).match(new RegExp(re.source, "gi")) || []).length;
    if (hits > 0 && (!best || hits > best.hits)) best = { name, file: path.join(REFERENCES, file), hits };
  }
  return best ? { name: best.name, file: best.file } : { name: "general", file: path.join(REFERENCES, "team-brief-template.md") };
}

// The script score for the rough prompt, so the model never has to invent one.
function scoreLine(text, threshold) {
  const ev = evaluate(text, threshold);
  return `Prompt score (computed by script, not by the model): ${ev.overall}/10. Weakest: ${ev.weakest.join(", ")}. Target: ${threshold}+.`;
}

function emptyAsk(flag, what, mode) {
  return {
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: `The user typed /reprompt ${flag} with no text. Ask them in one sentence ${what}, then continue the /reprompt protocol in ${mode}.`,
    },
  };
}

function buildTeamContext(arg, threshold, runId) {
  const text = String(arg || "").trim();
  if (!text) return emptyAsk("--team", "which task they want briefed for several agents", "TEAM MODE");
  const profile = teamProfile(text);
  const summary = `Team mode: the finished prompt will be a brief for several agents (${profile.name} profile). Target score: ${threshold}+.`;
  const context = [
    "RE-PROMPT PROTOCOL START",
    "TEAM MODE: the user wants one prompt that a lead agent can hand to a small team (multi-agent).",
    summary,
    scoreLine(text, threshold),
    "The normal /reprompt protocol still applies: score the rough prompt by script first, ask questions until the script says GOOD ENOUGH and the coverage checklist is complete, choose the technique, write the plain sections.",
    `Read ${profile.file} and ${path.join(REFERENCES, "repromptverse-template.md")} once, after you show the starting score. Use them only as a checklist of what a team brief needs. Do not copy their XML into the prompt.`,
    "Ask about: which parts can run independently, what each agent must hand back (a file or a short report), who checks the result, the stop rule (max rounds or time), and which tool will run the team. Ask only about gaps.",
    "The final prompt keeps the plain sections and adds, inside `## Task` or its own `## Team` section, a table with the columns Agent, Owns, Output, Check. Include a `## Done list` section of 3 to 8 checkable items that the lead checks the team against. Use 2 to 5 agents with no overlapping ownership, one writer per output file, an order (parallel or in sequence), a stop rule, and at most 2 retries per agent. If one agent can do the job, say so and give a normal single prompt instead.",
    "Never start the team yourself. After the final reply, the usual \"What next?\" choices apply; only start agents if the user picks \"Run it now\".",
    `Rough prompt: ${text}`,
    ...(runId ? [`Run id for the log: ${runId}`] : []),
  ].join("\n");
  return { systemMessage: summary, hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: context } };
}

function buildBuildContext(arg, threshold, runId) {
  const text = String(arg || "").trim();
  if (!text) return emptyAsk("--build", "what they want built (an app, game, site or document)", "BUILD MODE");
  const summary = `Build mode: the finished prompt will build a whole product in one run. Target score: ${threshold}+.`;
  const context = [
    "RE-PROMPT PROTOCOL START",
    "BUILD MODE: the user wants one prompt that builds a whole thing (an app, game, site, deck or document) in a single autonomous run.",
    summary,
    scoreLine(text, threshold),
    "The normal /reprompt protocol still applies: score the rough prompt by script first, ask questions until the script says GOOD ENOUGH and the coverage checklist is complete, choose the technique, write the plain sections.",
    `Read ${path.join(REFERENCES, "oneshot-template.md")} once, after you show the starting score. Use it as a checklist for the questions, in plain words, inside the protocol's question rounds (aim the first round at these): what they are making, anything it should feel like (ask for something the agent can look at, such as a link, screenshot or file), what it is built with, and how far it should go. Never use the words exemplar, orchestrator or termination condition with the user.`,
    "The final prompt keeps the plain sections. Put a done-list of 5 to 8 checkable items under `## How to check it works`. Put every hard negative the user states (for example never touch auth, no new dependencies) word for word under `## Rules`. Do not add a no-libraries rule unless the user asks.",
    "Default to finishing in one session. Only write the long loop variant (loop keywords, hours of babysitting) if the user explicitly chooses it, and then say the cost in one plain sentence first.",
    "Never start building yourself. After the final reply, the usual \"What next?\" choices apply.",
    `Rough prompt: ${text}`,
    ...(runId ? [`Run id for the log: ${runId}`] : []),
  ].join("\n");
  return { systemMessage: summary, hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: context } };
}

module.exports = { parseTeam, parseBuild, buildTeamContext, buildBuildContext, teamProfile };
