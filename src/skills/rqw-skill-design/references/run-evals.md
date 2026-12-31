# Evals of a skill

## The file

`evals/evals.json` in the skill directory, or `evals.json` in the repo's mirror test directory when tests live outside `src/`. `{ "skill_name", "evals": [{ "id", "prompt", "should_trigger", "files": [], "expected_output", "assertions": [] }] }`, 2-4 atomic verifiable assertions per case. At least 3 cases: the core workflow; an isolated executable case when scripts or contracts change, otherwise a boundary or file-edit case; a near-miss from the same domain with overlapping keywords (`should_trigger: false`), not an off-topic one; its worker only picks a skill, so assert non-selection and stopping. A hidden skill (`disable-slash-command: true` or `hide: true`) has no near-miss: the owner's word opens it, so its workers are told to read it at once, and at least 2 cases are enough. Prompts never spell the tested skill's `name`. `files` are paths from the repo root or the skill directory; the case sees them under the same path. Cases run with full tools: a skill that reaches servers or accounts says in the prompt to stop before the real call. Keep working cases, upgrading legacy fields. A new rule gets a case; a changed rule changes its case, never a second one beside it. The rule is gone, or another case already catches the same failure: propose the case to the owner and delete it only on his word. Text moved or reworded with no new rule: no new cases. A positive case never asserts which skill was chosen: the script settles that.

## The run

Run `bun "<skill-dir>/scripts/run.js" <SKILL.md> [evals.json]` (defaults to `gemini-helium-medium` via `agy` with `HARNESS_MINI_HEADLESS=1` and neighbor skills from `~/.gemini/config/skills`). One call checks the files, gives every case a fresh agent, a shuffled catalog of real skills with `NONE` (none for a hidden skill) and a working folder of sample files, and adds a baseline (`old_skill` from `HEAD`, else `without_skill`). The folder keeps case edits apart, not the agent from its environment.

- `--baseline=<id|all>`: the default is the first positive case with `files`; name the positive case your change is about, `all` after a move or removal.
- `--old=<git ref|path>`: the old version for the baseline and for `split:`: the copy from **Nothing lost** of `SKILL.md`, or a ref when `HEAD` already holds your edit (`<ref>:<old folder>` after a move).
- `--model=<exact id>`: bare id for `agy` (e.g. `gemini-helium-medium`), or `provider/id:level` for `omp`.

## Grading

The script settles triggers and near-misses (`PASS`, `FAIL`); `trigger ok`, for a hidden skill `opened`, still needs grading:
- start from what a program found: worker and tool errors, unparsable files, the diff. Case files are deleted: a case that needs a project check asks its worker to run it, and a failure shows as a tool error;
- every assertion `PASS` or `FAIL` with a quote, no benefit of the doubt;
- a write outside the working folder the skill does not call for, an off-map reference read or a retry loop is a defect of the skill text even when the assertions pass;
- against the baseline (it has no trigger step): a rule that adds nothing over it is cut only if this task added it; an older one, moved or reworded, is named to the user as a candidate to give up.

On `FAIL` fix the general cause in the skill, never by copying words of the test prompt or weakening a valid assertion, and rerun the same command once: the whole set, prompts unchanged. Then report the gap. A cheap model can fail what the working model passes: the case stays `FAIL`, and when the baseline fails the same assertion and you find no cause in the text, report a possible model limit instead of adding text to the skill. A case that stays red never just stays: show it to the owner, he decides whether to fix or delete it.
