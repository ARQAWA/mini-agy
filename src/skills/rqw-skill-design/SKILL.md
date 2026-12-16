---
name: rqw-skill-design
description: "Use this skill when creating, analyzing, auditing, editing, updating, refactoring, or optimizing ANY agent skill (SKILL.md), including read-only skill analysis or proposing optimizations. ALWAYS read this skill first before analyzing or touching any SKILL.md, even if given an exact path or indirect wording ('turn this into a process', 'save this workflow', 'fix our skill after this mistake', 'анализ скилла', 'проанализируй скилл', 'создай скилл', 'обнови скилл', 'оптимизируй скилл', 'преврати в процесс'). Not for non-skill docs like README.md or AGENTS.md."
---

# Agent Skills Workflow

Create, analyze, edit, and optimize agent skills using the verbatim local Agent Skills guides in `references/`.
Default to editing an existing skill when one already covers the domain; create a new skill only for a distinct workflow.

## File Tree and Lazy-Load Reference Map

Read only the files or line slices needed for the current task using `read_file` with `Path` (resolved relative to this skill directory) and `StartLine` / `EndLine` (omit `StartLine`/`EndLine` when covering a whole file). Never fetch external web URLs.

```text
rqw-skill-design/
├── SKILL.md
└── references/
    ├── best-practices.md
    ├── specification.md
    ├── evaluating-skills.md
    ├── optimizing-descriptions.md
    └── using-scripts.md
```

| Lazy-load target (`references/<file>`, `StartLine`-`EndLine`) | Section | When to read |
| --- | --- | --- |
| `references/best-practices.md` (5-31) | Start from real expertise | Creating a skill from a session or project artifacts |
| `references/best-practices.md` (32-43) | Refine with real execution | Reviewing eval traces or iterating after runs |
| `references/best-practices.md` (44-89) | Spending context wisely | Auditing lines, scoping coherent units, splitting to `references/` |
| `references/best-practices.md` (90-158) | Calibrating control | Choosing strict commands vs guidelines, defaults, procedures over declarations |
| `references/best-practices.md` (159-267) | Patterns for effective instructions | Writing `Gotchas`, `assets/` templates, checklists, validation loops, plan-validate-execute |
| `references/specification.md` (5-206) | Directory structure and `SKILL.md` format | Checking frontmatter fields (`compatibility`, `license`, `metadata`, `allowed-tools`) or strict naming rules |
| `references/specification.md` (207-270) | Optional dirs, progressive disclosure, validation | Adding `scripts/`, `references/`, `assets/` or checking validation rules |
| `references/evaluating-skills.md` (7-124) | Designing test cases and running evals | Structuring `evals/evals.json` or multi-case eval runs |
| `references/evaluating-skills.md` (125-296) | Assertions, grading, iterating | Writing grading rubrics or analyzing failure patterns across trials |
| `references/optimizing-descriptions.md` (9-72) | Triggering, writing descriptions, trigger queries | Tuning `description` or writing should-trigger / near-miss queries |
| `references/optimizing-descriptions.md` (73-189) | Testing triggers, splits, optimization loop | Running quantitative trigger-rate optimization |
| `references/using-scripts.md` (7-122) | One-off commands and referencing scripts | Calling CLI tools or wiring `scripts/` from `SKILL.md` |
| `references/using-scripts.md` (123-300) | Self-contained scripts and agentic CLI design | Writing new bundled scripts in `scripts/` |

## 1. Mode and Evidence Gather (1 Parallel Turn)

- **Analyze (read-only)**: audit or propose optimizations for a skill when the user did NOT order file edits. Gather evidence below and reply directly with grounded findings and minimal proposed changes - skip section 2 (no file or `evals/evals.json` writes) and section 3 (no `invoke_subagent` eval runs).
- **Create**: turn a just-completed task, or only the exact part of the session the user names, into a new skill. Ignore unrelated session steps.
- **Edit / Optimize**: read the target `SKILL.md` plus its `references/`, `assets/`, `scripts/`, and existing `evals/evals.json` (in the skill directory or repo mirror test directory) first. Fix mistakes, add gotchas, trim bloat, split large content, or tune triggers without breaking working rules or existing regression cases.

In **one parallel turn**, load everything missing from context:
1. Relevant `references/*.md` file(s) or exact line ranges from the map above (`best-practices.md` whole on a full Create/Edit/Optimize; narrow slice only for a single-section fix).
2. Target skill files and existing `evals/evals.json` (in Analyze and Edit/Optimize); when Section 3 will run, also load 3-5 neighbor skills' `name` + `description` (repo first, else installed) and, in Edit/Optimize, capture the pre-edit `old_skill` snapshot right here in Phase 1 (`git show HEAD:<path>`, or copy to `/tmp` strictly before Phase 2 writes - never in the same parallel batch as `write`/`edit`).
3. `CLAUDE.md` and `AGENTS.md` (skip if already in context).
4. `git log -n 10 --oneline` (for related project decisions and fix patterns).

Use ONLY steps that actually worked in this session, user corrections, observed input/output formats, and project rules from those files and git history. Never fill gaps with generic LLM advice ("handle errors properly", "follow best practices"). If a required rule is missing from session and files, ask the user before writing.

## 2. Write Files (1 Parallel Turn)

In **Create** and **Edit / Optimize** modes only, write `SKILL.md`, any `references/` or `assets/` or `scripts/`, and `evals/evals.json` (in the skill directory, or the repo's mirror test directory if tests live outside `src/`) in **one parallel turn**:
- **Name and folder**: match `^[a-z0-9]+(-[a-z0-9]+)*$`, max 64 chars, identical to parent folder (`<name>/SKILL.md`).
- **Description**: max 1024 chars, format `Use this skill when...` or `Используй этот скилл, когда...`, pushy, includes implicit user situations and near-miss exclusions.
- **Size and progressive disclosure**: keep `SKILL.md` <= 500 lines and <= 5000 tokens. Move heavy reference material to `references/` (one level deep, with a map stating when to read each file or `StartLine`-`EndLine` range), reusable templates to `assets/`, and fragile repeated logic to `scripts/`.
- **Structure**: follow `references/best-practices.md` - scope as a coherent unit, favor reusable procedures over one-off declarations, use strict commands for fragile steps and rationale + one default for judgment calls, add checklists / validation loops / plan-validate-execute where fit, and include a dedicated `## Gotchas` section updated from user corrections.
- **Line audit**: check every line and ask "would the agent fail without this line?" Delete any line where the answer is no.
- **Bundled script precedence**: internal bundled scripts expose only arguments actually called by the skill and reuse existing repo helpers first; generic CLI ergonomics in `references/using-scripts.md` (`--help`, `--dry-run`, etc.) never widen the order or override project minimalism rules.
- **Unified `evals/evals.json` and regression**: format `{ "skill_name": "<name>", "evals": [{ "id": "<kebab-slug>", "prompt": "...", "should_trigger": true|false, "files": [], "expected_output": "...", "assertions": ["..."] }] }`. Every eval (including `should_trigger: false`) must have 2-4 atomic verifiable `assertions`. Require >= 3 scenarios: (1) core positive workflow (`should_trigger: true`), (2) isolated executable case whenever scripts or contracts change, otherwise a boundary or file-edit case (`should_trigger: true`), (3) strong domain near-miss (`should_trigger: false` with overlapping domain keywords, not off-topic). In **Edit / Optimize**, never drop existing working cases - preserve regression cases (upgrading legacy fields if needed) and add or update cases for the new change.
- **Scope**: do not edit unrelated project files (`AGENTS.md`, `CLAUDE.md`) unless the user asked.

## 3. Run Real Evals (1 Parallel `invoke_subagent` Turn)

In **Create** and **Edit / Optimize** modes, running these evals is a mandatory step of this skill; do not skip it under general test-execution limits (skip in **Analyze** read-only mode). If `invoke_subagent` is unavailable, report that explicitly and run a direct structural check instead.

Run all scenarios from `evals/evals.json` **plus +1 baseline worker** on the core positive scenario in **one parallel turn** calling `invoke_subagent` (`TypeName: "self"`, `Role: "Skill Eval <id>"`) and wait for reactive wakeup replies:
- **Blind catalog trigger**: pass each scenario worker its `prompt` and a neutral shuffled catalog of `name` + `description` (and `SKILL.md` paths) from 4-6 real repo skills (target + neighbor skills, unmarked; fall back to installed skills if < 4) plus `NONE` (basic tools suffice).
  - **Step 1 (before reading any `SKILL.md`, never naming the target skill in the worker prompt)**: output `TRIGGER: <skill-name>` or `TRIGGER: NONE`.
  - For `should_trigger: false`: give the blind catalog and instruct the worker ONLY to output `TRIGGER: <skill-name>` or `TRIGGER: NONE` and stop (`PASS` only if the parent grades that the target skill was NOT selected).
  - For `should_trigger: true`: instruct the worker to output `TRIGGER`, stop if `NONE`, otherwise read the chosen skill's `SKILL.md`, lazy-load only the `references/` slices its map directs, and execute the task in the isolated sandbox (parent grades any wrong `TRIGGER` as a trigger `FAIL`).
- **Baseline delta (+1 worker in the same parallel turn)**: run the core positive `prompt` with `without_skill` in **Create** (basic tools only, no `SKILL.md`) or `old_skill` in **Edit / Optimize** (the Phase 1 pre-edit snapshot from `git show HEAD:<path>` or `/tmp` copy captured strictly before Phase 2 writes; `without_skill` if newly created). Compare delta on `assertions` and trace cleanliness (extra turns, unneeded `references/` reads, tool errors); prune any rule that adds no quality or step-saving gain over baseline as bloat.
- **Sandbox isolation**: for any file/script-modifying run, namespace sandboxes as `/tmp/skill-eval-<run_tag>-<id>` (never put `<skill-name>` in sandbox path) with `rm -rf` before copying input `files` and guaranteed `rm -rf` cleanup after capturing `diff`/artifacts.
- **Deterministic scoring and trace audit**: for file/code tasks, run programmatic checks first (exit code, JSON/YAML/frontmatter validity, `diff`, project checks), then grade every item in `assertions` as `PASS` or `FAIL` strictly quoting observed `evidence` (no benefit of the doubt). Audit the execution trace too: penalize reading all `references/` off-map, retry loops, and writes outside the sandbox.
- **Full regression rerun (max 1-2 autofix cycles)**: on `FAIL`, generalize the root cause in `SKILL.md` (never hardcode words/paths from the test prompt or weaken valid `assertions`), then rerun the **entire** `evals/evals.json` set in **one parallel turn** with the **exact original prompt unchanged** (never add hints). If `FAIL` persists, report the gap honestly.

Report: (1) files created or changed, (2) per-worker trigger, assertion `PASS`/`FAIL` + `evidence`, and baseline delta, (3) summary of actions performed and any unverified gap.

## Gotchas

- **Skipping this skill when given an exact path**: editing a named `SKILL.md` directly drops `Gotchas`, trigger tuning, and evals. Always follow this workflow for any skill creation, edit, or optimization.
- **Paraphrasing `references/best-practices.md` from memory**: working from memory drops key patterns (`Favor procedures over declarations`, `Design coherent units`, `assets/`, validation loops). Always lazy-load the exact local reference section.
- **Loading all 5 reference files at once or breaking `StartLine`-`EndLine` ranges**: reading unused guides wastes context, and editing `references/*.md` shifts headings. Load only applicable map rows, and re-verify `StartLine`-`EndLine` line numbers whenever any `references/*.md` is touched.
- **Drafting from general knowledge**: adding advice not proven in the session creates generic filler. Ground every rule in session evidence, `CLAUDE.md`/`AGENTS.md`, or `git`.
- **Faking evals, vacuum `TRIGGER: yes/no`, or leaking the target skill**: regex checks, single-file `TRIGGER: yes/no` prompts, or naming `<target-skill>` in Step 1 break trigger validity. Always run all `evals/evals.json` cases via the unmarked shuffled catalog + `NONE` plus +1 baseline; in Analyze, never write files or spawn `invoke_subagent`.
- **Partial reruns, hinting retries, or teaching to the test**: rerunning only one failed eval, adding prompt hints after `FAIL`, tailoring rules to test-prompt wording/paths, or weakening valid `assertions` hides regressions. Generalize fixes and rerun the full `evals/evals.json` suite with the exact original prompt unchanged.
- **Unisolated sandboxes, `old_skill` copy races, or editing unrelated files**: shared `/tmp` paths leak state, `<skill-name>` in paths leaks the blind trigger, `cp -r` in the write batch races `write`/`edit`, and skill work must not touch `AGENTS.md` or `CLAUDE.md`. Capture `/tmp` snapshots in Phase 1 and isolate runs in `/tmp/skill-eval-<run_tag>-<id>` with `rm -rf` before and after.
- **Bloating `SKILL.md` on edits**: appending fixes without pruning breaks compactness and the 500-line / 5000-token limit. Audit every line, cut rules that fail to beat baseline, and move heavy material to `references/`.
- **Generic CLI flags in internal scripts**: adding `--help`/`--dry-run` or duplicating repo helpers from `references/using-scripts.md` bloats internal scripts; expose only arguments the skill actually calls.
