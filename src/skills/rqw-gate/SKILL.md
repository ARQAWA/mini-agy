---
name: rqw-gate
description: "Use this skill when blindreview sends you here for order-based acceptance, not for general code review."
disable-slash-command: true
---

# Gate

Checks finished work against the owner's actual order before merge, push, install, or release (unless auditing already-delivered work).
A session without `invoke_subagent` tells its parent and stops. In a subagent, escalate owner questions through the parent.

## 1. Hygiene
Freeze edits. Remove task scratch files (`/tmp` and repo), unordered edits, and broken references in live code or current docs after file deletes or renames.

## 2. Pass 1 (one fresh subagent)
Get `session` from your system prompt (`<appDataDir>/brain/<conversation-id>/.system_generated/logs/transcript_full.jsonl`, or `none` if absent).
Call `invoke_subagent` once with `TypeName: "self"`, `Model: "flash"`, `Role: "Acceptance Reviewer"`, and this `Prompt` filled in, then end your turn to wait for its reactive wakeup reply (never poll):

```text
Read-only acceptance review: do not edit files, call memory tools, or run tests, builds, project scripts, or apps (only read-only git/grep inspection and the read-only `node -e` transcript filter in step 1 are allowed).
session: <absolute path to transcript_full.jsonl, or `none`>
repo: <work directory>
base: <start commit, or `none`>
scope: <ONLY verbatim owner words from this review call, or `all`; never author words or artifact paths>
work: <non-git outputs or review artifacts like PLAN.md/scan.md, or `git`>
outside: <pre-existing unrelated changed paths untouched by this task, or `none`>
order: <only when `session: none`: verbatim owner messages and the prompts they answer>

1. Order: if `session` is a path, run a short read-only `node -e` filter on `session` (`transcript_full.jsonl`, never truncated `transcript.jsonl`, and never fall back to `order:` on a session read error) printing all active-task `USER_INPUT` (`source === "USER_EXPLICIT"`, extracting `<USER_REQUEST>` plus any `@[ITEM]` slash-command blocks while stripping clock `<ADDITIONAL_METADATA>` and `<USER_SETTINGS_CHANGE>`) and `ask_question` tool calls (`PLANNER_RESPONSE.tool_calls` paired with the following `GENERIC` `A1:` result), pulling only the targeted preceding `PLANNER_RESPONSE.content` needed to resolve a short reply or plan approval (never dump all assistant steps or raw tool outputs). Honor option selections, custom answers, accepted plan bullets, and owner-named documents; ignore unanswered/cancelled/errored asks, compaction `CHECKPOINT` summaries, and unapproved assistant suggestions. Later owner words override, cancel, or defer earlier ones (drop cancelled or deferred items); `scope:` narrows what to check when not `all`. If `session: none`, use `order:` and any owner-named document. List concrete ordered items `R1..Rn` and limits `L1..Ln`.
2. Work and part audit: in `repo`, when `base` is not `none`, run read-only `git status --short --untracked-files=all`, `git diff --name-status <base>`, and `git diff <base>`; read every changed, new, or untracked file and `work:` item (with `base: none`, read `work:` directly; ignore `outside:` paths untouched by this task). If files were deleted or renamed, grep `repo` for broken references in live code or current docs (unless repair was forbidden by an `L<n>`). Check current-state doc claims against the diff, `work:`, and relevant transcript tool-result steps. Map every `R1..Rn` (`done` / `missing` / `wrong`) and `L1..Ln` (`kept` / `violated`). Split every changed, new, or untracked file and `work:` result into independently removable parts (features, CLI flags like `--help`/`--dry-run`, branches, settings, exports, comments, tests, doc hunks), mapping each part to `R<n>` (ONLY if `R<n>` fails without it; `L<n>` never orders a part), `repo-rule` (minimal matching test, README, or DECISIONS strictly mirroring `R<n>`), or `no requirement`.
3. Report only proven serious blockers of three kinds (omit style, wording precision, method choice, "what-if" scenarios, unrequested guards/tests, dated past state, marked-replaced history, and post-review delivery steps - do not mention non-findings even as notes):
   - `missing` / `wrong`: any `R<n>` item or sub-part missing, contradicting the order or `L<n>`, leaving broken references in live code or current docs, or stating a false fact in changed current-state docs contradicting the diff, `work:`, or transcript tool-result outputs.
   - `extra`: any part mapped to `no requirement`, or an ordered item built noticeably bigger than requested - unrequested CLI flags (`--help`, `--dry-run`), extra cleanup/fallback branches, unnamed piggyback edits (settings, defaults, comments, exports, unrelated doc hunks), duplicate rules, leftover scratch files, or bloated speculative tests (broad phrases like "clean up" or generic reference guides never authorize uncalled flags or unnamed edits).
   - `criteria`: any existing rule, setting, test expectation, reference, or verification check weakened or dropped relative to `base` without an explicit owner order invalidating that exact check and (when the guarded behavior stays active) a replacement check catching the real failure.
4. Reply with no preamble or extra notes: line 1 MUST be exact `CLEAN` (zero blockers, zero `missing`/`wrong`/`violated`, zero `no requirement`) or `FINDINGS`; then compact `R1..Rn` / `L1..Ln` status lines; then one compact `<file>: <part>->R<n>|repo-rule|no requirement, ...` line for EVERY changed, new, or untracked file (and `work:` item); then (on `FINDINGS`) numbered blockers: `<kind> | <file:line> | <owner quote or broken check> | <1-line smallest fix or removal>`.
```

Wait for the reactive wakeup reply. A crashed reply, one missing exact `CLEAN` / `FINDINGS` on line 1, one omitting `R1..Rn` or any changed/new file from the part map, or `CLEAN` alongside `no requirement` / `missing` / `wrong` / `violated` is not a verdict: repeat Pass 1 once, then stop and report to the owner.
Line 1 `CLEAN`: stop the subagent (`manage_subagents` with `Action: "kill"` and `ConversationIds: [<conversationId>]`, ignoring already-completed/not-found); the work is accepted.

## 3. Fix and Delta (max 1 retry, no loops)
1. Open each flagged place yourself. Fix all valid blockers in one smallest batch (remove extras first; never weaken a check to pass).
2. Never self-close a blocker as `settled`. If a blocker is wrong or cuts a critical part, leave it untouched as disputed for the owner.
3. If fixes were made, run at most one delta check: message the same reviewer via `send_message` (`Recipient: <conversationId>`; if delivery fails, spawn one delta `invoke_subagent` with `TypeName: "self"`, `Model: "flash"`, `Role: "Acceptance Reviewer"` and Pass-1 findings) naming fixed blockers and touched files, instructing it to re-read `git status --short --untracked-files=all`, `git diff <base>`, and touched files in `repo` directly (never trust pasted diffs) to re-verify every Pass-1 blocker and check new edits for any new blocker, and reply with line 1 `CLEAN` or `FINDINGS`. End your turn to wait for the delta reply, then call `manage_subagents` (`Action: "kill"`, `ConversationIds: [<conversationId>]`, ignoring already-completed/not-found).
4. Delta `CLEAN` with zero disputed items: accepted. Any blocker still open after the delta, or any disputed item: stop before merge/push/install and ask the owner (via parent if in a subagent) one short question per dispute. Any edit after `CLEAN` invalidates it and requires a delta check (if the 1 delta budget is already spent, stop and escalate).

## Gotchas
- **Using `transcript.jsonl` or manual `order:` when `transcript_full.jsonl` exists**: compact `transcript.jsonl` truncates long messages (`truncated_fields`) and summarizing owner words hides `ask_question` answers; always pass `transcript_full.jsonl`, filter only `USER_INPUT` + `ask_question` (plus targeted preceding `PLANNER_RESPONSE.content`), and use verbatim `order:` only when `session: none`.
- **Putting artifacts in `scope:` or dumping raw tool outputs**: putting `PLAN.md` in `scope:` treats author artifacts as owner words, and dumping raw `GENERIC` outputs bloats reviewer context; put review artifacts in `work:` and print only owner inputs and `ask_question` answers.
- **Killing the subagent before its reply or trusting `git diff <prev>..HEAD`**: `send_message` returns before the delta runs and uncommitted fixes do not move `HEAD`; always wait for the reactive delta reply before `manage_subagents` `kill`, and make the reviewer read working-tree `git diff <base>` and touched files in `repo`.
- **Spinning Round 3+, self-closing disputes, or editing after `CLEAN`**: never run extra rounds or override a blocker yourself; after 1 batched fix + 1 delta check, escalate any open dispute straight to the owner before merge, push, install, or release, and re-check if any file changes after `CLEAN`.
