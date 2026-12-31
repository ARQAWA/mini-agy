---
name: rqw-skill-design
description: "Work on agent skills: create from finished sessions, take lessons, break down, speed up, split, fix, or any other order about a skill. Starts only by the owner's order."
disable-slash-command: true
---

# Skill designer

Talk about a skill orders nothing, `AGENTS.md`, rules, and README are not skills: close this and go on with his message.

Do the actions he named, in his order. He asks for anything else about a skill: do exactly that, the five actions are no limit. Every job has the same three moves, such a request takes only those it needs:
1. **Read** what it needs in one response.
2. **Show** short numbered blocks: what, why (his words, a session, or `file:line`), your pick. Up to seven per message, the most useful first, the rest in the next ones until the list is empty. A new point against a rule already in the skill is its own block: "было: A; теперь: B".
3. **Write** only the numbers he accepted, in one batch, then **Check**.

You never decide for him: nothing is written before his answer, and what he did not answer stays as it was. He gave the exact change himself: write it at once. Steps come from real sessions and his words, never from general knowledge. The analysis is yours: no analyst agents.

Only work taken from past sessions needs a session. He did not name it: find the likely ones, let him pick. There is none: ask for it. Search and read sessions only in the current project, another one only when he names it. They are read with `/usr/bin/python3 ~/.gemini/harness-mini/talk.py` over `transcript_full.jsonl`: first his messages in full with the replies in brief, then the real calls and results of the steps you need.

## Create
1. Read every session he named and the skills that already cover the domain. One covers it: propose to change that one.
2. Show the skills you see in these sessions. For each: the words that call it, the steps in order, who does each step (script, model, owner), the session it comes from, and what he corrected there. Steps that failed or that he cancelled stay out. Where sessions differ, ask. An addition of your own, however small, is a question, not a step.
3. Write `SKILL.md`, a script for every step with one right result, and `evals.json` with his real requests. A skill that costs time or money gets `disable-slash-command: true`, and its words go to the project's `AGENTS.md`, or to `<control_words>` when it is for every project.

## Lessons
1. Read the sessions where the skill ran: his corrections, tool errors, repeated steps. For each find the line that caused it, or the place where a line is missing.
2. Show per lesson: `<n>. <what went wrong> | <his words, or "слов нет"> | <file:line>: <old> -> <new>`. First choice is to fix or delete a line, second to move the step into the script, last to add one. A one-time order is not a rule: say so.
3. Write.

## Break down
Read-only. Show the steps as they really run: step | script, model, owner, or waiting | how long in the last run | what it catches | what it repeats or contradicts, `file:line`. Then your proposals. No files, no evals.

## Speed up
1. Follow the last real run from the order to the result: what the owner waited for, step by step. Agents run beside each other: count the waiting, not the sum.
2. Show cuts, the largest gain first: `<n>. <what goes> | <what it guarded> | <did it ever catch anything, where> | <time saved, or "не замерено">`. Every item carries all four, a step moved, rewritten or run in parallel too; nothing guarded or caught: say so. Look for: a check of a check, a second round, the same file read twice, waiting that could run in parallel, model work with one right answer (to the script), duplicates, conflicts, "just in case" branches. Shorter wording saves no time: do not propose it.
3. Write the accepted cuts. A guard he did not name stays.

## Split
The check prints `split:` when a `SKILL.md` is past 7200 characters, close to the limit of 8000. Finish the ordered work, then show him the ready split; never split unasked.
1. Show what goes where: steps with one right result to `scripts/`; text only a subagent reads to its own file; a branch most runs do not need to `references/`, opened by a condition the request shows; an independent job with its own words to a separate skill. Bans, stop conditions, and gotchas stay.
2. Write. Prose moves word for word, nothing is condensed.

## Writing
- `name`: kebab-case, same as the folder. `description`: what it does and the owner's words that call it, near misses excluded; a hidden skill needs no words there.
- Every line earns its place: without it the agent would fail. No rule twice, no story behind a rule, no retelling of a script.
- Agents, including eval workers, use the user's regular tools, settings and login. Write limits in the skill and its tasks, never as sandboxes, separate profiles, hooks or tool filters.
- Strict commands for fragile steps; one default with its reason for judgment calls. Facts, paths, and limits, not advice.
- **Slices**: after editing `references/*.md` re-verify every `:N-M`, the script only checks the bounds.

## References

A verbatim Agent Skills guide; where it says to cut existing text, **Nothing lost** wins. Paths are relative to this skill directory. Read only the rows the task needs, never the whole file. Never fetch external web URLs.

| Slice | When to read |
| --- | --- |
| `references/best-practices.md:5-43` | Refining a skill after real runs |
| `references/best-practices.md:44-89` | Auditing lines, scoping coherent units, splitting to `references/` |
| `references/best-practices.md:90-158` | Strict commands vs guidelines, defaults, procedures over declarations |
| `references/best-practices.md:159-267` | `Gotchas`, `assets/` templates, checklists, validation loops, plan-validate-execute |

## Check
```bash
bun "<skill-dir>/scripts/run.js" <SKILL.md> [evals.json]
```
- Once at the end of the batch with `evals.json`; how to write and grade cases: `references/run-evals.md`. Without `evals.json` only for a typo or a changed model id.
- A `FAIL` inside the accepted numbers: fix the cause, one more run, then report what still fails. Outside them: show him. Never weaken a case, never add a stronger model.
- Default eval runner: `gemini-helium-medium` via `agy`. Pass `--model=<exact id>` when the project or owner names another (bare id for `agy`, `provider/id:level` for `omp`). Not permitted, unavailable or refused: tell him, run no other.
- **Nothing lost** is separate from evals, even without `evals.json`. Old text moved, merged, or removed as a repeat, in any action: copy the old folder to a fresh temp dir before you write. Run one read-only cross-family audit via `omp` (write `{"disabledExtensions":["extension-module:rqw-system-core"]}` to `<tmp-no-reminder.json>` first, remove it after):
  `omp -p --no-session --agent-name sub --config <tmp-no-reminder.json> --model openai-codex/gpt-6.1-terra:high "<prompt>"`
  (if you are GPT: `anthropic/claude-sonnet-5-6:high`; if `omp` is unavailable: a fresh read-only `invoke_subagent` on your own model). Give only the old and the new files and ask for every statement missing, weaker, or changed. Only read code, test texts, requirements and documents: no project run, test, build, probe, or logs; mark what reading cannot settle as `unknown`, not kept. Restore real losses, name accepted cuts, give the changed places to the same auditor once more. Never skip it on your own.

Report in up to five short lines: what changed, what went and by whose word, the result of the check, what is not checked.
