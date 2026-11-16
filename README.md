# Prompt Engineer Assistant

A Claude Code plugin. Type `/reprompt` followed by a rough prompt and it will:

1. **Score it first.** A script (not the model) scores the prompt out of 10 on six dimensions: clarity, specificity, structure, constraints, verifiability and decomposition.
2. **Ask questions until it is good.** There is no cap on rounds. Every round offers "Skip the rest and use assumptions".
3. **Pick a technique.** It states `Technique: zero-shot`, `one-shot` or `few-shot` with a reason. Drafted examples need your approval.
4. **Write the improved prompt** in plain sections (Role, Task, Why this matters, Rules, Examples, Output format, How to check it works), scored by the same script.

It runs only when you type `/reprompt`. Normal prompts are never touched.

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
