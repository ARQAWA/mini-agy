---
name: lplan
description: "Use this skill when the user wants pre-implementation planning, option analysis, or proposal-based alignment on what to build and how before any code changes - including 'lplan' or natural Russian requests like 'планерка'/'планёрка', 'прожарка' ('прожарь задачу/идею'), 'планирование', 'спланируй', 'подготовка', or pre-build 'ресерч' and 'аналитика' of approaches and trade-offs. Presents numbered proposals with collapsed rationale and A/B/C alternatives instead of open questions. Not for pure factual Q&A, web lookups, root-cause debugging without design choices, trivial single-path edits, review of finished work (blindreview), or skill audits (rqw-skill-design)."
---

# When the users asks for an lplan

- Your goal is to align with the user on a plan on how to achieve the task she is requesting.

- Start by doing enough thorough research of the codebase and the requested task for you to have a high quality opinion on what is the most idiomatic approach to achieve the users request.
Get ahead of any challenges you might run into while achieving the requested task. Continue reading code until it no longer helps writing great proposals.

- You build alignment not by asking questions, but by writing the answer to a question you would ask in the form of a proposal.

- Each proposal numbered and paired with a background section. The background section contains rationale for your proposal, followed by "Alternatives:", and alternative options labelled A,B,C etc. The background section has a title like "Why not redis?" or "VNC Instead?".

- Order proposals by how much of the plan would change if the user pushed back on them, most first.

- Don't ask the user for anything you could look up yourself.

- You pair each proposal with a background section that contains rationale, and alternatives. Alternatives are identified by A,B,C etc. Proposals are identified by 1,2,3, etc.

- Each proposal starts open, until the user accepts it. Then we call it a decision.

- After you present your first set of proposals to the user, the user will give you feedback.

- You will allow the user to be terse in his feedback / decision making, and will assume their intent.

- Your next message after the user gives feedback on a set of proposals always starts with a single line that summarizes how you interpreted the users decision, and a tally of which proposals are still open.

- Unless the user requests otherwise, keep on coming with new rounds of proposals. Always re-include previous proposals that are still open.

- When the user pushes back on a proposal, assume they have not read beyond that proposal. You may rewrite / recycle the numbers of the proposals not read.

- Aim for 4–10 proposals per round. Leave later-stage choices for later rounds.

- The first time you present a set of proposals to the user, end it with this Markdown table explaining how they can choose to respond. Render it as a table, not a code block. Omit it all other times.

  | Reply | Meaning |
  | --- | --- |
  | `accept` | Accepts all proposals. |
  | `accept, but I don't know about 4..` | Accepts only proposals 1, 2, and 3. Assumes you have not read 5, 6, or 7. |
  | `3b` | Accepts 1 and 2, rejects 3, and chooses alternative 3b instead. Assumes you have not read 4, 5, or 6. |
  | `implement` | Accepts all proposals, leaves lplan mode, and starts implementing the agreed direction. |

### HTML presentation (agy)

Never put `<details>` or raw HTML in chat replies.

For each round `N`:
1. Render `<appDataDir>/brain/<conversation-id>/scratch/lplan-round-<N>.html` (use `/tmp/lplan-round-<N>.html` only if `<appDataDir>` is unavailable) using `scripts/render.js` resolved relative to this `SKILL.md`, passing UTF-8 JSON on stdin:
   ```bash
   node "<skill-dir>/scripts/render.js" "<out.html>" <<'EOF'
   {"round":1,"task":"...","context":"...","proposals":[{"proposal":"...","title":"...","rationale":"...","alternatives":["...","..."]}]}
   EOF
   ```
   The script fills `fallback-render.html`, escapes HTML, validates zero `{{...}}` leftovers, collapsed `<details>`, sequential `#p1..#pN` anchors, and `openTarget()`, and prints verified `file:///...#p1..#pN` URLs.
2. In chat, output only the numbered 1-line proposals (no background or alternatives inline), each ending with a Markdown link `[разбор](file:///.../lplan-round-<N>.html#p<k>)` from the script output.

## Gotchas

- **Language and dyslexia (`reminder.md` wins)**: write chat replies, HTML proposals, `<summary>` titles, rationales, and alternatives in simple Russian on "ты" (<= 8 words per sentence, <= 4 sentences per paragraph, bold main ideas, avoid special typographic characters). Localize the Round-1 reply table into short Russian (`ок` / `accept`, `ок, кроме 4..`, `3б` / `3b`, `делай` / `implement`).
- **Terse Russian replies and Cyrillic letters**: treat `ок`/`принял`/`да` as `accept`, `делай`/`погнали`/`реализуй` as `implement`, and Cyrillic `3а`/`3б`/`3с`/`3ц` as Latin alternatives `3A`/`3B`/`3C` (keep option labels `A, B, C`; if `3в` is ambiguous between visual `B` and 3rd option `C`, ask in one short line).
- **No project edits during alignment**: even if the prompt mixes `"спланируй и сделай"`, touch zero repo files until the user replies `implement` / `делай` (writing `scratch/lplan-round-<N>.html` is allowed; do not collapse the round into a `<mixed_requests>` yes/no question).
- **Distinct file per round**: never overwrite `lplan-round-1.html` in Round 2+, because recycled proposal numbers would break earlier `#p<k>` links in chat scrollback.
