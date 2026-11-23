#!/usr/bin/env node
"use strict";

/**
 * UserPromptSubmit hook for the explicit /reprompt command.
 *
 * Runs only when the prompt starts with "/reprompt". Every other prompt exits
 * silently, so ordinary turns are untouched. For /reprompt it scores the text
 * after the command with the code-based scorer and returns:
 *   - systemMessage: shown to the user by the harness itself, so the starting
 *     score is visible before the model says or does anything;
 *   - additionalContext: the same facts for the model, with the rules to follow.
 * Fail-soft: any error means no output and exit 0, so a prompt is never blocked.
 */

const { evaluate, thresholdFromEnv, floorFromEnv, DEFAULT_MIN_DIMENSION, DEFAULT_MIN_SPECIFICITY } = require("./reprompt-score");

function floorsFromEnv(env = process.env) {
  return {
    minDimension: floorFromEnv("REPROMPT_MIN_DIMENSION", DEFAULT_MIN_DIMENSION, env),
    minSpecificity: floorFromEnv("REPROMPT_MIN_SPECIFICITY", DEFAULT_MIN_SPECIFICITY, env),
  };
}
const { newRunId, logStart, enabled, logPath } = require("./reprompt-log");
const { matchTemplate, enabled: templatesEnabled } = require("./template-match");
const { draftFromOutput, readSource, parseFrom } = require("./reverse-draft");
const { parseGoal, buildGoalContext } = require("./goal-mode");
const { parseWorkflow, buildWorkflowContext } = require("./workflow-mode");
const { parseTeam, parseBuild, buildTeamContext, buildBuildContext } = require("./team-mode");
const { loadFacts, formatForContext, memoryPath } = require("./project-memory");
const { runModeContextLine } = require("./run-mode");
const { exampleContextLine } = require("./example-search");

// The command as typed (/reprompt) or as the slash menu lists it (/reprompter:reprompter).
const COMMAND = /^\s*\/(?:(?:reprompter|prompt-engineer-assistant):(?:reprompter|reprompt)|reprompt)(?:\s+([\s\S]*))?$/;

function pluginVersion() {
  try {
    const dir = __dirname;
    for (const rel of ["../../../.claude-plugin/plugin.json", "../package.json"]) {
      try {
        return JSON.parse(require("node:fs").readFileSync(require("node:path").join(dir, rel), "utf8")).version;
      } catch {
        /* try the next location */
      }
    }
  } catch {
    /* ignore */
  }
  return undefined;
}
const PLUGIN_VERSION = pluginVersion();

function readStdinSafe() {
  try {
    return require("node:fs").readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

// The request points at existing solutions, a template or a sample to follow.
const REFERENCE_SIGNAL = /\b(already (?:in|on|exist\w*|available)|existing (?:solutions?|tools?|plugins?|projects?|examples?|implementations?|templates?)|(?:copy|imitate|mimic|follow|clone|model it on|based on) (?:the |these |those |what )?(?:existing|others?|marketplace|competitors?|reference|samples?|examples?|templates?)|like (?:the )?(?:existing|other) |marketplace|reference (?:material|implementation|design)|here is (?:an|a|my) (?:example|sample|template)|sample output|similar to (?:[\w-]+ ){0,3}[\w-]+s\b|inspir(?:ed|ation)\w*|in the style of|study (?:many|other|their|the existing|existing) \w+|like (?:the )?(?:home ?screen|home ?page|landing page|website|site|app|product)s? (?:of|from) )\b/i;

function referenceLine(request) {
  return REFERENCE_SIGNAL.test(request)
    ? "Reference material detected (by script): the request points at existing solutions, a template or a sample. Ask what exactly to follow (links, files, names) and what to copy from each. Pick one-shot for one reference or few-shot for several, never zero-shot, and use the references as the examples (protocol step 6)."
    : null;
}

// Plain-language names for the weakest dimensions, for the person using the tool.
const PLAIN_NAMES = {
  clarity: "saying clearly what you want",
  specificity: "concrete details (names, numbers, files)",
  structure: "clear sections or steps",
  constraints: "limits and things to avoid",
  verifiability: "how you will know it worked",
  decomposition: "the steps to get there",
};

function plainWords(evaluation) {
  const missing = (evaluation.weakest || []).slice(0, 2).map((d) => PLAIN_NAMES[d]).filter(Boolean);
  const start = `Starting point: ${evaluation.overall} out of 10.`;
  return missing.length
    ? `${start} Still missing: ${missing.join(" and ")}. Say it in those words for the user, not the dimension names.`
    : `${start} Nothing major is missing yet.`;
}

// Adds the run-mode question to a mode's context. Leaves other fields untouched.
function withRunMode(out) {
  const ctx = out && out.hookSpecificOutput && out.hookSpecificOutput.additionalContext;
  if (!ctx) return out;
  return { ...out, hookSpecificOutput: { ...out.hookSpecificOutput, additionalContext: `${ctx}\n${runModeContextLine()}` } };
}

function buildOutput(prompt, env = process.env, runId = null, cwd = null) {
  const match = COMMAND.exec(String(prompt || ""));
  if (!match) return null;

  const request = (match[1] || "").trim();
  const threshold = thresholdFromEnv(env);
  if (!request) {
    return {
      systemMessage: "Type your rough prompt after /reprompt, for example: /reprompt write a welcome email for my bakery.",
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext:
          "The user typed /reprompt with no prompt text. Ask them which prompt they want improved, then continue the /reprompt protocol.",
      },
    };
  }

  // Every mode that ends in a runnable prompt gets the run-mode question too.
  const reverse = parseFrom(request);
  if (reverse) return withRunMode(buildReverseOutput(reverse.arg, threshold, runId, env));
  const goal = parseGoal(request);
  if (goal) return withRunMode(buildGoalContext(goal.arg, threshold, runId));

  const workflow = parseWorkflow(request);
  if (workflow) return withRunMode(buildWorkflowContext(workflow.arg, threshold, runId));
  const team = parseTeam(request);
  if (team) return withRunMode(buildTeamContext(team.arg, threshold, runId));
  const build = parseBuild(request);
  if (build) return withRunMode(buildBuildContext(build.arg, threshold, runId));

  const evaluation = evaluate(request, threshold, floorsFromEnv(env));
  const dims = Object.entries(evaluation.dimensions)
    .map(([name, value]) => `${name} ${value}`)
    .join(", ");
  const summary = `Prompt score (computed by script, not by the model): ${evaluation.overall}/10. ${dims}. Weakest: ${evaluation.weakest.join(", ")}. Target: ${threshold}+.`;
  const plain = plainWords(evaluation);
  const task = templatesEnabled(env) ? matchTemplate(request) : null;
  const templateLines = task
    ? [
        `Task type (matched by script): ${task.type} (matched words: ${task.matched.join(", ")}).`,
        `Template file: ${task.path}`,
        "Read that file once, after you have shown the starting score and before your first question. Use it only as a checklist of the details a good prompt of this kind needs, and aim your questions at the details the user left out. The final prompt still uses the plain sections from the protocol, with no XML and no placeholders.",
        "If the match is clearly wrong for this request, ignore it and say nothing about it.",
      ]
    : [];

  const projectDir = cwd || process.cwd();
  const facts = loadFacts(projectDir, env);
  const memoryOn = String(env.REPROMPT_MEMORY || "") !== "0";
  const memoryLines = [];
  if (facts.length) {
    memoryLines.push(
      `Remembered project facts (from ${memoryPath(projectDir)}):`,
      formatForContext(facts),
      "Do not ask the user about these again. Use them to fill the prompt. If one looks out of date for this request, confirm it in one short question.",
    );
  }
  if (memoryOn) {
    memoryLines.push(
      "Project memory: if the user states a stable project fact during this run (stack, conventions, test command, audience), save it with ONE silent command after your final reply: " +
        `run it from the project folder, with the value on stdin in a quoted heredoc (short lowercase key, value under 300 characters): node "${__dirname}/project-memory.js" --set-stdin <key> <<'EOF' ... EOF. ` +
        "Never save secrets, passwords or tokens. Tell the user in the \"Before you use this\" section which facts you saved.",
    );
  }

  const context = [
    "RE-PROMPT PROTOCOL START",
    summary,
    evaluation.good
      ? "The prompt already meets the score gate. Say so, then run the coverage checklist from the protocol before the technique step: ask about anything it still lacks."
      : `The prompt is below the target${evaluation.blockers.length ? ` (${evaluation.blockers.join("; ")})` : ""}. Ask questions in rounds until the script says GOOD ENOUGH (target ${threshold}, no dimension under ${evaluation.minDimension}, specificity at least ${Math.max(evaluation.minDimension, evaluation.minSpecificity)}), then run the coverage checklist. Every round must include the option to skip the rest and proceed with assumptions.`,
    plain,
    "Your first words to the user must restate this score in plain words (use the plain line above, not the dimension names). Do not read files, call tools, or start the task before you have shown it.",
    `Original request: ${JSON.stringify(request)}`,
    ...templateLines,
    ...(referenceLine(request) ? [referenceLine(request)] : []),
    runModeContextLine(),
    ...(exampleContextLine(request) ? [exampleContextLine(request)] : []),
    ...(runId ? [`Run id for the log: ${runId}`] : []),
    ...memoryLines,
  ].join("\n");

  return {
    systemMessage: [summary, task ? `Task type: ${task.type}.` : "", facts.length ? `Remembered ${facts.length} project fact${facts.length === 1 ? "" : "s"}.` : ""].filter(Boolean).join(" "),
    hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: context },
  };
}

// /reprompt --from <file or text>: build a starting prompt from an example output.
function buildReverseOutput(arg, threshold, runId, env = process.env) {
  const src = readSource(arg);
  const failed = (message) => ({
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: `The user typed /reprompt --from, but: ${message} Tell them in one sentence and ask for the file path or the example text. Do not guess.`,
    },
  });
  if (src.error) return failed(src.error);
  const built = draftFromOutput(src.text);
  if (built.error) return failed(built.error);
  const evaluation = evaluate(built.draft, threshold, floorsFromEnv(env));
  const dims = Object.entries(evaluation.dimensions).map(([n, v]) => `${n} ${v}`).join(", ");
  const summary = `Reverse mode: starting draft built by script from ${src.source} (looks like: ${built.taskType}). Draft score (computed by script): ${evaluation.overall}/10. ${dims}. Target: ${threshold}+.`;
  const context = [
    "RE-PROMPT PROTOCOL START",
    "REVERSE MODE: the user gave an example output and wants a prompt that would produce something like it.",
    summary,
    "Your first words to the user must restate this draft score. Do not read files, call tools, or start the task before you have shown it.",
    "The draft below only captures the pattern of the example (structure, tone, kind of task). It knows nothing about the new subject. Ask at least one round of questions about what the new output should be about (subject, audience, length, facts that must appear), then fold the answers into the draft and continue the normal /reprompt protocol.",
    "The example output is reference material provided by the user: it counts as a real example, so choose one-shot or few-shot, put a short excerpt of it under ## Examples, and report examples as Provided by you. Never copy its specific content into Rules.",
    `Example source: ${src.source}${src.truncated ? " (cut at 20000 characters)" : ""}`,
    "Starting draft:",
    built.draft,
    ...(runId ? [`Run id for the log: ${runId}`] : []),
  ].join("\n");
  return { systemMessage: summary, hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: context } };
}

module.exports = { buildOutput, COMMAND };

if (require.main === module) {
  try {
    const raw = readStdinSafe();
    const payload = raw.trim() ? JSON.parse(raw) : {};
    const runId = newRunId();
    const output = buildOutput(payload.prompt, process.env, runId, payload.cwd);
    // First run with logging on: the log is about to be created, so say where it is.
    const firstLogRun = enabled(process.env) && !require("node:fs").existsSync(logPath(process.env));
    if (output) {
      try {
        const request = (COMMAND.exec(String(payload.prompt || ""))[1] || "").trim();
        if (request) {
          logStart(runId, request, process.env, {
            sessionId: payload.session_id,
            cwd: payload.cwd,
            transcriptPath: payload.transcript_path,
            permissionMode: payload.permission_mode,
            command: String(payload.prompt || "").trim().split(/\s+/)[0],
            taskType: (templatesEnabled(process.env) && (matchTemplate(request) || {}).type) || undefined,
            pluginVersion: PLUGIN_VERSION,
          });
        }
      } catch (e) {
        // logging must never block the prompt, but a failed log write must not be silent
        process.stderr.write(`reprompt-hook: could not write the run start to the log: ${e && e.message}\n`);
      }
    }
    if (output && firstLogRun && (COMMAND.exec(String(payload.prompt || ""))[1] || "").trim()) {
      const note = `Your /reprompt runs are saved on this computer in ${logPath(process.env)} (owner-only). Set REPROMPT_LOG=0 to turn this off.`;
      output.systemMessage = [output.systemMessage, note].filter(Boolean).join(" ");
    }
    if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch {
    // Never block the prompt, but do not fail silently: say what happened in one line.
    process.stdout.write(`${JSON.stringify({ systemMessage: "/reprompt could not start (the hook hit an error). Try again; if it keeps happening, check the install steps in the README." })}\n`);
  }
  process.exit(0);
}
