# Live test checklist (for when you have time)

Open a fresh session after updating the plugin (`claude plugin update prompt-engineer-assistant@reprompter --scope user`, then restart). After each run tell me "read the log" and I will check it with `--check` and `--show --full`.

1. **Reference material.** `/reprompt build a skill recommender, copy the existing solutions already in the marketplace`
   - Expect: a question about what exactly to follow, and `Technique: few-shot` or `one-shot`, never zero-shot.
2. **Stricter gate.** Answer the first round with short, vague answers.
   - Expect: another round, naming a weak dimension, even if the score is above 7.
3. **Coverage checklist.** Answer everything except the audience.
   - Expect: a question about the audience before the prompt is delivered.
4. **Role and why.** Read the delivered prompt.
   - Expect: a specific role (domain and situation), and a "Why this matters" in your own words, or a note that it was left out.
5. **Verdict.** Pick "Done".
   - Expect: "How was this prompt?" with Good, OK, Bad. Your answer shows in `--show --full`.
6. **Team mode.** `/reprompt --team audit my project's API routes`
   - Expect: a table with Agent, Owns, Output, Check, and no agents started.
7. **Build mode.** `/reprompt --build a habit tracker web app`
   - Expect: at most four plain questions, a done-list of 5 to 8 items, and no building until "Run it now".
8. **Reverse, goal, workflow.** `/reprompt --from <a file>`, `/reprompt --goal <text>`, `/reprompt --workflow <text>`.
   - Expect: the starting draft, a `/goal` block and a Workflow block, each copied exactly.
