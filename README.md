# Prompt Engineer Assistant

A Claude Code plugin. Type `/reprompt` followed by a rough prompt and it will:

1. **Score it first.** A script (not the model) scores the prompt out of 10 on six dimensions: clarity, specificity, structure, constraints, verifiability and decomposition.
2. **Ask questions until it is good.** There is no cap on rounds. Every round offers "Skip the rest and use assumptions".
3. **Pick a technique.** It states `Technique: zero-shot`, `one-shot` or `few-shot` with a reason. For one-shot or few-shot, it searches the web for 2-3 real companies that already solve the problem (see below). Drafted examples need your approval.
4. **Write the improved prompt** in plain sections (Role, Task, Why this matters, Rules, Examples, Output format, How to check it works), scored by the same script.
5. **Ask how to run it.** After you pick "Run it now", choose a run mode (see below).

It runs only when you type `/reprompt`. Normal prompts are never touched.

The gate is 7/10 overall, with no dimension under 3 and specificity at least 5. A coverage checklist (goal, audience, constraints, output format, success check, examples or reference) must also be complete, so a templated prompt cannot end the questions early.

## Modes

| Command | What you get |
|---|---|
| `/reprompt <prompt>` | The normal improved prompt. |
| `/reprompt --from <file or text>` | Reverse mode: a prompt written from an example output. |
| `/reprompt --goal <text>` | The prompt plus a `/goal` command block. |
| `/reprompt --workflow <text>` | The prompt plus a Workflow command block, with the parallel steps named. |
| `/reprompt --team <text>` | A brief for a small team of agents: who owns what, what each hands back, how each is checked. |
| `/reprompt --build <text>` | A prompt that builds a whole app, game, site or document in one run, with a done-list. |

Nothing starts running until you pick "Run it now". At the end you are asked "How was this prompt?"; the answer is saved in the run log.

## Run modes

After you pick "Run it now", choose how the prompt runs:

| Mode | What happens |
|---|---|
| Autonomous loop | Keeps building until every item on the prompt's done-list passes, then stops and reports. It does not ask questions while it runs. |
| Ask before critical actions | Runs without asking, but stops and asks before any gated action. |
| Step by step | The usual way: one step at a time, you drive each step. |

Gated actions in the "ask before critical actions" mode are: production deploys or prod data, push or merge to main, deleting files or data, and installing packages or calling paid APIs. The list is fixed for now, and you can add more by editing the skill.

Work is done on a branch, never pushed straight to main. The skill is told to record the chosen mode with the run id; the run log only records it if the skill follows that step.

## Few-shot examples

When the chosen technique is one-shot or few-shot, the skill searches the web for 2-3 real companies or products that already solve the same problem. Each suggestion shows:

- the company,
- a source link,
- the source type (screenshots, HTML page, reviews, public code, docs, PDF or video),
- a fit score from 0 to 10 against your problem.

You then pick which source type to use as examples. Suggestions without a link are rejected. Zero-shot prompts skip this step.

## Run log

Every `/reprompt` run is saved on your machine in `~/.reprompter/reprompt-log.jsonl`: your original prompt, the final prompt, both scores, the technique, question rounds and whether you skipped. Nothing is sent anywhere. Read it with `node plugin/skills/reprompter/scripts/reprompt-log.js --show`. Turn it off with `REPROMPT_LOG=0`.

## Install

```bash
claude --plugin-dir ./plugin
```

or add this repository as a plugin marketplace and install `prompt-engineer-assistant`.

## Dashboard

`dashboard/reprompt-dashboard.html` is a single page (no build step) that charts your runs. Open it in a browser, then pick `~/.reprompter/reprompt-log.jsonl` (or drop it on the page). It only reads the file; nothing leaves your machine. Use "Load sample data" to preview it. It was built from a prompt written by `/reprompt`.

## Tests

```bash
npm run check
```

## Credit

Forked from [RePrompter](https://github.com/AytuncYildizli/reprompter) by Aytunc Yildizli (MIT). The six-dimension scorer comes from there. Older RePrompter modes are kept for later review in `references/legacy-modes.md`.

## License

MIT. See [LICENSE](LICENSE).
