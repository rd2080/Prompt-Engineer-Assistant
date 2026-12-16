---
name: reprompt
disable-model-invocation: true
allowed-tools: Bash(node *reprompt-score.js*), Bash(node *reprompt-log.js*), Bash(node *reprompt-copy.js*), Bash(node *project-memory.js*)
description: |
  Runs only when the user types the /reprompt command. Never select this skill from keywords or phrasing, and never offer it on your own.
  Once invoked, it scores the prompt with a script, asks follow-up questions until the score reaches 7/10 with no weak dimension and the prompt covers what a good prompt needs, picks zero-shot, one-shot or few-shot, and writes an improved prompt.
metadata:
  based-on: RePrompter by AytuncYildizli (MIT)
  version: 14.5.3
---

# /reprompt

## /reprompt protocol (takes precedence over everything below)

This section governs every `/reprompt` run. Where any later rule says to skip questions, default an answer, use `<assumptions>` in place of asking, use XML tags, ids or judge prompts in what the user reads, or show a self-assessed score, this section wins.

### The score

- **A script computes every score, never you.** The script is `${CLAUDE_SKILL_DIR}/scripts/reprompt-score.js`. Feed it text on stdin with a quoted heredoc, so no quoting breaks and no temp file is needed:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/reprompt-score.js" <<'RPT_EOF'
<the full draft prompt, exactly as it will be shown>
RPT_EOF
```

- Score the delivered prompt with the same command plus `--final`. That mode holds the final prompt to stricter floors: verifiability at least 5 and specificity at least 6. A prompt with no checkable success test does not count as good, however tidy it looks.
- Run only this command to score. Never write the text to a file first. The good-enough gate is 7/10 overall, with no dimension under 3 and specificity at least 5. The script's verdict line says `GOOD ENOUGH` or `NEEDS MORE DETAIL` and names the blocking dimensions; follow the verdict, not the overall number alone.
- **One draft, one score.** The thing you score is always the full draft prompt in its final reading format (see "The final prompt" below), never a shorter set of notes. Every score you report must be the script's number for the exact draft you are showing.
- **Never edit after scoring.** The prompt you deliver must be byte-for-byte the text that got the reported score. If you change even one word, score it again and report the new number. Write each score once, in one form (for example `7.8/10`), and use that same number everywhere in the reply.

### The coverage checklist

A high score can come from structure and keywords alone, so the score never ends the questions by itself. Before you stop asking (and before step 6), check that the draft states each of these with real content from the user, not generic filler you wrote yourself:

1. **Goal:** what the prompt must achieve, in the user's words.
2. **Audience or user:** who will use the result, or who the model should write for.
3. **Constraints:** concrete limits (tools, stack, size, things to avoid), each tied to this task.
4. **Output format:** what the result looks like (files, sections, table, length).
5. **Success check:** how the user will tell it worked, specific to this task.
6. **Examples or reference:** real examples or reference material the user has, or a clear "none".

If any item is missing, vague or only filled by your own default, ask about it in the next round, even when the script says `GOOD ENOUGH`. A rule such as "must be accurate" or a check such as "verify the result is correct" counts as filler. One answer can cover several items, so ask only about the gaps. Items the project memory already answers count as covered. The skip choice still wins: after a skip, fill the gaps with assumptions and list them (step 5). In the log, write one `coverage:` line per item as `<item> | <covered|assumed> | <where it came from>` (see step 9).

### The flow

1. **Show the starting score first.** A hook has already scored the user's request and put the result in your context (look for "RE-PROMPT PROTOCOL START"). Open your reply by restating that score and the two weakest dimensions in plain words, before reading files, calling tools or doing anything else. If no such context is present, score the user's request with the script yourself and show it first.
   **Task type.** If the hook context names a task type and a template file, read that file once, after showing the starting score. Use it only as a checklist of the details a good prompt of that kind needs (for example symptoms and verification for a bugfix), and aim your questions at what the user left out. The final prompt still follows the plain sections below, with no XML and no placeholders. If the match is clearly wrong, ignore it.
   **Reverse mode.** If the hook context says REVERSE MODE, the user gave an example output with `/reprompt --from <file or text>`. The hook has already built a starting draft by script. Restate its score, ask at least one round about the new subject (the example cannot tell you), treat the example as a real example (one-shot or few-shot, examples Provided by you), and follow the rest of the protocol.
   **Goal mode.** If the hook context says GOAL MODE, the user typed `/reprompt --goal <text>`. Run the normal protocol and keep the prompt in the plain sections. After the final prompt block, add one more fenced block with the `/goal` command line from the hook context, copied exactly.

   **Team mode.** If the hook context says TEAM MODE, the user typed `/reprompt --team <text>`. Follow the normal protocol and the extra rules in the hook context. The finished prompt is a brief a lead agent can hand to a small team, with a table of agents, what each owns, what each hands back and how each is checked. Never start the team until the user picks "Run it now".
   **Build mode.** If the hook context says BUILD MODE, the user typed `/reprompt --build <text>`. Follow the normal protocol and the extra rules in the hook context. The finished prompt builds a whole app, game, site or document in one run, with a done-list under "How to check it works". Never start building until the user picks "Run it now".
   **Reference material flag.** If the hook context says "Reference material detected", follow it: ask what to follow, never choose zero-shot, and use the references as the examples.

   **Workflow mode.** If the hook context says WORKFLOW MODE, the user typed `/reprompt --workflow <text>`. Follow the normal protocol, and name the independent parallel steps and the check each must pass. The final reply also includes the workflow command block from the hook, copied exactly. The prompt itself stays in plain sections, and never start a Workflow run until the user chooses it.
2. **Never run the task.** `/reprompt` only produces an improved prompt. Do not edit files or execute the work. You may read files to make questions specific.
   **Project memory.** The hook may list "Remembered project facts" for this project (stack, conventions, test command, audience, tone). Treat them as answered: do not ask about them again, use them to fill the prompt, and confirm one in a single short question only if it looks out of date. When the user states a new stable project fact, save it with one silent command after your final reply, using the exact command in the hook context. Never save secrets, passwords or tokens, and name the saved facts in "Before you use this".
3. **Ask until the score is good and the prompt is complete. There is no limit on questions.** While the script verdict is `NEEDS MORE DETAIL` (overall below 7, or any dimension under its floor), or the coverage checklist below has a gap, ask a round of questions with the `AskUserQuestion` tool, aimed at the weakest dimensions. Aim each round at the blocking dimensions and checklist gaps. Each round has at most 3 content questions plus one closing question (see step 5). Never answer a question yourself with an assumption or a default while the user is still answering. Do not repeat a question the user already answered. If `AskUserQuestion` is unavailable, ask the same questions as a short numbered list in plain text, and still offer the skip choice in words. Never mention the tool or that it is unavailable.
4. **Re-score after every round.** Fold the answers into the full draft prompt, score that draft with the script, and tell the user in one line: `Score: 6.2/10 (target 7). Still weak: verifiability, decomposition.` Repeat from step 3 until the script says `GOOD ENOUGH` and the coverage checklist is complete, or the user skips.
   After each round, log it as a silent step with no commentary, in the same shell call as the score script when you can. Use the run id from the hook context; skip it if there is none. Record everything: each question with its options, the user's answers word for word, and the full draft you just scored. The script scores the draft itself.

   Write the log as plain `key: value` lines, never JSON: braces with quotes make the shell call get blocked. One `question:` line per question (options after ` | options: `, separated by `; `), one `answer:` line per answer, then the draft after the `=== draft` line.

```bash
node "${CLAUDE_SKILL_DIR}/scripts/reprompt-log.js" --event round --run <run id> <<'RPT_EOF'
round: <n>
question: <question 1> | options: <option a>; <option b>; <option c>
question: <question 2> | options: <option a>; <option b>
answer: <the user's answer to question 1, word for word>
answer: <the user's answer to question 2, word for word>
skip-chosen: <yes|no>
=== draft
<the full draft you just scored>
RPT_EOF
```
5. **The user can always skip.** The closing question of every round is: "Keep answering questions?" with the choices "Keep going" and "Skip the rest and use assumptions". If the user picks skip, or clearly asks to stop ("skip", "proceed", "that is all I know"), stop asking. A short or vague answer such as "just make it good" is NOT a skip: score the draft again and ask the next round. Fill every remaining gap with a sensible assumption, and list each one plainly in the final message under "Assumptions I made because you skipped questions". Assumptions are allowed only after a skip, never instead of asking.
6. **Choose the technique.** Decide zero-shot, one-shot or few-shot, and print one line in exactly this form for every run: `Technique: <zero-shot | one-shot | few-shot> - <one-sentence reason>`.
   - **Zero-shot** (instructions only): the task is common and the instructions fully define the output.
   - **One-shot** (one example): the output format is unusual or strict and one example shows it better than words.
   - **Few-shot** (3 to 5 examples): classification, extraction, tagging, scoring or style tasks, where label boundaries are fuzzy or mixed cases exist. Cover every label and at least one edge case.
   - **A named model is a reference, never zero-shot:** if the user points at an existing product, site, app or company as the model ("similar to other portfolio websites", "like the homescreen of Google Antigravity", "inspired by", "study many portfolios"), treat it as reference material. One named model means one-shot; several mean few-shot. Common-task wording does not override this.
   - **Reference material, a fourth trigger for one-shot or few-shot:** the user points to existing solutions, a template, a sample or a reference and wants it followed, copied or imitated (for example "based on solutions already in the marketplace, start with them and copy them"). Do not pick zero-shot for such a prompt. Pick one-shot for one reference and few-shot for several, and use the reference material as the examples (see step 7). Check this trigger before you settle on zero-shot, even for a build or coding task.
   - **Weigh every technique, then choose.** For each of the three, and for the reference-material trigger, decide whether it matches and why. You record this in the log (step 9), so be honest about close calls.
6b. **Search for real examples (one-shot or few-shot only).** If the technique is one-shot or few-shot and the user has no examples of their own, web-search for 2-3 real companies or products that already solve this problem. Each suggestion needs a company, a source link (http or https only), a source type (screenshots, html-page, reviews, public-code, docs, pdf or video) and a fit score from 0 to 10 against the user's problem statement. Check the list before you show it: pipe the suggestions as a JSON list into `node "${CLAUDE_SKILL_DIR}/scripts/example-search.js"`. If it exits 1, it names each problem (for example a missing link); fix those and check again. Show its ranked output, best fit first, as a short list, and never show a suggestion without its link. Then ask which source type to use as the examples, and treat the chosen ones as drafts for step 7. Skip this step for zero-shot. The hook's "Example search" line says when it applies. If web search is denied or unavailable, say so in one line, name no companies, products or tools, show no fit scores, and ask the user for sources or a sample of real examples. Nothing from memory is shown as an example. Open each source before you list it: fetch the page and read it. Keep only sources you actually opened, and describe only what the page showed. A search summary alone is not enough. If you cannot open a source, leave it out.
7. **Examples need the user's say-so.** For one-shot and few-shot, first ask whether the user has real examples. If they do, use them. If they do not, draft the examples, show them to the user as a short numbered list (outside the final prompt), and ask with `AskUserQuestion`: "Approve these examples?" with the choices "Approve", "Change some (tell me what)", "Redraw all of them" and "Leave examples out". The user can type feedback with the "Other" choice. Revise and ask again until the user approves or drops them. Never put drafted examples in the final prompt without this approval, unless the user skipped questions.
8. **Deliver, then score the delivered text.** Use the layout below, and score the prompt text before you send it.
9. **Log the run, then reply.** Just before you send the final reply, run this one command as a silent step, with no commentary. It records how you chose the technique, the "Before you use this" notes and the final prompt in one go. Use plain `key: value` lines, never JSON, and keep it to this single command: braces with quotes, or several commands chained together, make the shell call get blocked. Your final reply must follow right after it and must contain the whole deliverable (summary line, the prompt in its code block, and "Before you use this"), with the prompt byte-for-byte what you logged. Do not add any message after the reply, with one exception: right after it you call the `AskUserQuestion` tool for the "What next?" handoff (see "The handoff" below). Use the run id from the hook context ("Run id for the log"); skip the log step if there is none. `--rounds` is how many question rounds you asked, `--skipped` is `yes` or `no`, `--examples` is `provided`, `approved`, `unreviewed`, `left-out` or `none`. Write one `considered:` line for each of zero-shot, one-shot, few-shot and reference-material, as `<technique> | <yes|no> | <why>`, one `coverage:` line for each of the six checklist items, and one line per assumption and per still-weak note. The script scores the text itself and records the final score. If the user keeps talking after you deliver and you change the prompt, the conversation is captured automatically, so you do not need to log again.

```bash
node "${CLAUDE_SKILL_DIR}/scripts/reprompt-log.js" --finish --run <run id> --rounds <n> --skipped <yes|no> --technique <zero-shot|one-shot|few-shot> --examples <status> --model <your model id> <<'RPT_EOF'
technique-reason: <your one-sentence reason>
considered: zero-shot | <yes|no> | <why>
considered: one-shot | <yes|no> | <why>
considered: few-shot | <yes|no> | <why>
considered: reference-material | <yes|no> | <why>
coverage: <goal|audience|constraints|output-format|success-check|examples> | <covered|assumed> | <the user's words or the assumption>
examples-status: <status as shown to the user>
assumption: <one assumption per line, only if the user skipped>
still-weak: <one note per line>
closing-question: <the closing question you asked>
=== final prompt
<the final prompt, exactly as it will be delivered>
RPT_EOF
```

### The final prompt: written for people, not machines

- **Plain readable sections.** Use these headings, with a blank line between sections and one short line per bullet: `## Role`, `## Task`, `## Why this matters`, `## Rules`, `## Examples` (only if the technique needs them), `## Output format`, `## How to check it works`.
- **A real role and a real reason.** `## Role` names the domain, the kind of expertise and the situation for this task (for example "a backend engineer extending a small Node.js CLI"), never a generic "helpful assistant". `## Why this matters` restates the purpose and the user's own words about who benefits and what goes wrong without it. Never invent a reason: if the user has not said why, ask in a round, or leave the section out and say so under "Still weak".
- **No XML tags, no ids, no judge prompts, no verification-method fields.** "How to check it works" is a plain checklist of sentences a human can follow, for example `- Every label is one of the four allowed values.`
- **Only what the build can make.** Placeholder images are SVG files drawn as code, unless the user names another format. Never ask for a file type or tool the build may not have.
- **Never claim an action happened before it did.** A form with no service connected shows a "not connected yet" note, never a "sent" message. Mark every placeholder as one.
- **Keep it short.** Short sentences, one rule per bullet, no walls of text.
- **Tables.** If the prompt asks for table output, write the table inside the prompt as an aligned pipe table with a header row and a separator row, one blank line before and after it.
- **One code block.** Put the whole prompt inside a single fenced code block so spacing and tables show exactly as written, and the user can copy it in one go. Score the text inside the fence, without the fence lines.

### The reply layout (in this order)

1. A summary line: `Score: <before> -> <after>/10 (computed by script)` and the technique line.
2. The final prompt, in the single code block.
3. A closing section named `Before you use this`, always last, containing:
   - **Examples:** how many there are and their status: `Provided by you`, `Drafted by me and approved by you`, `Drafted by me, not reviewed`, `Left out`, or `Not needed (zero-shot)`.
   - **Assumptions I made because you skipped questions:** only if the user skipped. One short bullet each.
   - **Still weak:** dimensions under 5, in plain words, with what would improve them.

Do not end the reply with a question, an offer or a "next steps" line. The form in "The handoff" is the only place the next step is asked, so the user answers once. Never write lines such as "Your next step is...", "Should I run it now...", or "Run it now or copy it?" in the reply. The "What next?" form replaces them.

### The handoff (after the reply)

The order is fixed: (1) the silent `--finish` log command, (2) the final reply, which ends with the `Before you use this` section, (3) immediately, in the same turn, the `AskUserQuestion` call for "What next?". Step 3 is required every time a prompt is delivered. Do not stop, summarise or add text between step 2 and step 3.

Call `AskUserQuestion` with the question "What next?" and exactly these four choices. This form is the only prompt after the delivered prompt: never also ask run, adjust or copy in plain text first.

- "Run it now" (Claude does the work here; or choose "Copy to clipboard" and paste the prompt into any AI tool): first ask the run-mode question (below), then carry out the delivered prompt in the chosen mode.
- "Copy to clipboard": run the command below with the prompt text exactly as delivered, byte for byte, then confirm in one line.
- "Adjust it": ask what to change, then rescore with the script and log the change as before.
- "Done": ask for the verdict (see "The verdict" below), then say nothing more.

```bash
node "${CLAUDE_SKILL_DIR}/scripts/reprompt-copy.js" <<'RPT_EOF'
<the final prompt, exactly as delivered>
RPT_EOF
```

### The run mode (after "Run it now")

"Run it now" is a step of its own. Your next reply asks the run-mode form below and stops there. This step is required: until the user answers the form, make no tool call of any kind (no Artifact tool, no web search, no shell command, no file write, no build). The plugin's run guard enforces this in code: while a run waits for its mode, build tools are denied. Never treat a mode the user gave earlier, or in the same message as "Run it now", as the answer. Ask the form anyway.

Ask once with `AskUserQuestion`: "How should I run this?" and the choices:

- "Autonomous loop" (in plain words: do it all without asking): keep building until every item on the prompt's done-list passes, then stop and report. Do not ask questions while it runs. The plugin enforces this: if you try to stop before the run check says done, you are told to carry on.
- "Ask before critical actions" (in plain words: check with me before anything public, deleted or paid): run without asking, but stop and ask before any gated action: production deploys or prod data; push or merge to main; delete files or data; install packages or call paid APIs. The user may add more.
- "Step by step" (in plain words: one step at a time, you drive): the current behaviour, one step at a time with the user driving.

Work on a branch, never push to main, and log the chosen mode with the run id. Only the user's pick starts the build; never guess a mode.

The run check is required, and nothing else enforces it, so you must call it yourself. Call it before the first action of the build and before every action after that, and follow its answer every time. A run that builds without calling the run check is not a valid run. Pipe a JSON object into `node "${CLAUDE_SKILL_DIR}/scripts/run-loop.js"` (if `${CLAUDE_SKILL_DIR}` is not set, use the absolute path in the hook's "Run check" line) with `mode`, `doneList` (the items under "How to check it works", one string each), `results` (each done-item to true or false), `evidence` (each done-item to a short note of what you checked, such as the counts you got and the source links; a done-item marked true with no evidence stays pending) `checks` (for every done-item that a shell command can prove, the command: exit 0 passes it, and the run check ignores your own answer for that item) `action` (a short description of what you are about to do) and `statePath` (`.reprompt/runs/<run id>/progress.json`, so progress survives a context reset). If the answer is `ask`, stop and ask the user before doing it. If the answer is `blocked`, fix the done-list first. If the answer is `done`, stop and report. In "Ask before critical actions" mode, a `done` is not the end: the plugin then asks the user "Is this finished?" and only their yes ends the run. Otherwise carry on. Exit code 2 means the input was unreadable: fix it and call again.

### The verdict

When the user picks "Done" or "Copy to clipboard", and once after a "Run it now" task finishes, call `AskUserQuestion` with the question "How was this prompt?" and the choices "Good", "OK" and "Bad". Tell them they can type a short note with the "Other" choice. Then log it as a silent step, with no commentary, using the run id from the hook context (skip it if there is none), the verdict in lowercase and the note in the user's own words, or an empty note:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/reprompt-log.js" --feedback --run <run id> --verdict <good|ok|bad> --note "<the user's words>"
```

Ask only once per run. Never pick the verdict yourself. If the user ignores the question, log nothing. If `AskUserQuestion` is unavailable, skip it without mentioning it.

Rules for the handoff:

- "Never run the task" (step 2) applies until the user picks "Run it now". Only after that pick may you start the work.
- Never copy or run anything the user did not choose.
- If `AskUserQuestion` is unavailable, ask the same "What next?" in plain words with the same four choices. Never mention the tool or that it is unavailable.

---

## Modes

`/reprompt --from <example>` (reverse), `--goal`, `--workflow`, `--team` and `--build` are handled by the hook, which adds their rules to your context. The upstream project's full original text for these modes is kept in `references/legacy-modes.md`. Do not load or follow that file unless the user asks for it by name.
