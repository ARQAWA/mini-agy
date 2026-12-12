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

- **Analyze (read-only)**: audit or propose optimizations for a skill when the user did NOT order file edits. Gather evidence below and reply directly with grounded findings and minimal proposed changes - skip section 2 (no file or `evals.json` writes) and section 3 (no eval runs).
- **Create**: turn a just-completed task, or only the exact part of the session the user names, into a new skill. Ignore unrelated session steps.
- **Edit / Optimize**: read the target `SKILL.md` plus its `references/`, `assets/`, `scripts/`, and `evals/evals.json` first. Fix mistakes, add gotchas, trim bloat, split large content, or tune triggers without breaking working rules.

In **one parallel turn**, load everything missing from context:
1. Relevant `references/*.md` file(s) or exact line ranges from the map above (`best-practices.md` whole on a full Create/Edit/Optimize; narrow slice only for a single-section fix).
2. Target skill files (in Analyze and Edit/Optimize modes).
3. `CLAUDE.md` and `AGENTS.md` (skip if already in context).
4. `git log -n 10 --oneline` (for related project decisions and fix patterns).

Use ONLY steps that actually worked in this session, user corrections, observed input/output formats, and project rules from those files and git history. Never fill gaps with generic LLM advice ("handle errors properly", "follow best practices"). If a required rule is missing from session and files, ask the user before writing.

## 2. Write Files (1 Parallel Turn)

In **Create** and **Edit / Optimize** modes only, write `SKILL.md`, any `references/` or `assets/` or `scripts/`, and `evals/evals.json` in **one parallel turn**:
- **Name and folder**: match `^[a-z0-9]+(-[a-z0-9]+)*$`, max 64 chars, identical to parent folder (`<name>/SKILL.md`).
- **Description**: max 1024 chars, format `Use this skill when...` or `Используй этот скилл, когда...`, pushy, includes implicit user situations and near-miss exclusions.
- **Size and progressive disclosure**: keep `SKILL.md` <= 500 lines and <= 5000 tokens. Move heavy reference material to `references/` (one level deep, with a map stating when to read each file or section), reusable templates to `assets/`, and fragile repeated logic to `scripts/`.
- **Structure**: follow `references/best-practices.md` - scope as a coherent unit, favor reusable procedures over one-off declarations, use strict commands for fragile steps and rationale + one default for judgment calls, add checklists / validation loops / plan-validate-execute where fit, and include a dedicated `## Gotchas` section updated from user corrections.
- **Line audit**: check every line and ask "would the agent fail without this line?" Delete any line where the answer is no.
- **Bundled script precedence**: internal bundled scripts expose only arguments actually called by the skill and reuse existing repo helpers first; generic CLI ergonomics in references/using-scripts.md (--help, --dry-run, etc.) never widen the order or override project minimalism rules.
- **Scope**: do not edit unrelated project files (`AGENTS.md`, `CLAUDE.md`) unless the user asked.

## 3. Run Real Evals (1 Parallel `invoke_subagent` Turn)

In **Create** and **Edit / Optimize** modes, running these evals is a mandatory step of this skill; do not skip it under general test-execution limits (skip in **Analyze** read-only mode).

Create or update 2-3 realistic scenarios in `evals/evals.json` (in the skill directory, or the repo's mirror test directory if tests live outside `src/`), each with `id`, `prompt`, and `expected_output` (include a near-miss prompt when validating triggers).

Run all 2-3 scenarios in **one parallel turn** calling `invoke_subagent` (`TypeName: "self"`, `Role: "Skill Eval <id>"`) and wait for their reactive wakeup replies. Give each subagent the scenario `prompt`, the path to the new/edited `SKILL.md`, and this instruction:
> Read only `name` and `description` of `<path>` first and output `TRIGGER: yes` or `TRIGGER: no`. If `yes`, read the full `SKILL.md` (and any referenced file its map directs you to) and execute the scenario for real: for read-only tasks produce the exact output; for file-modifying tasks copy needed input files into `/tmp/skill-eval-<id>`, run the edits/commands there, report the observed diff/result, and remove `/tmp/skill-eval-<id>`.

If `invoke_subagent` is unavailable, report that explicitly and run a direct structural check instead. When a change alters executable scripts or contracts, include at least one isolated executable eval in `/tmp/skill-eval-<id>`, and on retry after `FAIL` reuse the **exact original prompt unchanged** (never add hints to the prompt). Grade outputs and execution traces against `expected_output`. If an eval fails, fix the skill once and re-run that eval. Report:
1. Files created or changed.
2. Eval results (`id`: PASS/FAIL + observed evidence).
3. Summary of actions performed and any unverified gap.

## Gotchas

- **Skipping this skill when given an exact path**: editing a named `SKILL.md` directly drops `Gotchas`, trigger tuning, and evals. Always follow this workflow for any skill creation, edit, or optimization.
- **Paraphrasing `references/best-practices.md` from memory**: working from memory drops key patterns (`Favor procedures over declarations`, `Design coherent units`, `assets/`, validation loops). Always lazy-load the exact local reference section.
- **Loading all 5 reference files at once**: reading `using-scripts.md` or `specification.md` when unnecessary wastes context and time. Load only the rows of the map that apply.
- **Drafting from general knowledge**: adding advice not proven in the session creates generic filler. Ground every rule in session evidence, `CLAUDE.md`/`AGENTS.md`, or `git`.
- **Faking evals with regex or skipping them**: in Create and Edit/Optimize modes, static checks do not verify triggering or real instruction following - always run all 2-3 scenarios in one parallel `invoke_subagent` turn. In Analyze (read-only) mode, never write `evals/evals.json`, edit `SKILL.md`, or spawn eval runs.
- **Editing unrelated files**: creating or updating a skill must not silently edit `AGENTS.md` or `CLAUDE.md`.
- **Bloating `SKILL.md` on edits**: appending fixes without pruning breaks the 500-line / 5000-token limit. Trim dead lines and move heavy material to `references/`.
- **Generic CLI flags in internal scripts**: adding `--help`/`--dry-run` or duplicating repo helpers from `references/using-scripts.md` bloats internal scripts; expose only arguments the skill actually calls.
- **Hinting eval retries after `FAIL`**: adding hints to a failed eval prompt hides missing skill instructions; re-run with the exact original prompt unchanged.
