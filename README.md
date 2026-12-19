# harness-mini

The owner's working rules for Google Antigravity CLI (`agy`). Ported from OMP Lite. Only `agy` is supported.
The GitHub repository is `ARQAWA/mini-agy`.

## Map

| File | What it is | Where it is installed |
| --- | --- | --- |
| `src/AGENTS.md` | The rules (including deadline-free agent wait/check rules). Always in the system prompt, for the main agent and subagents. | `~/.gemini/AGENTS.md` |
| `src/reminder.md` | The reminder: Communication and Workflow. | `~/.gemini/harness-mini/reminder.md` |
| `src/reminder.py` | Hook `PreInvocation` (runs on `/usr/bin/python3`, independent of Homebrew `node`). Injects the reminder once per owner message, and restores the reminder plus verbatim owner quotes and `git status` once after compaction (`CHECKPOINT`). Skips subagents. | `~/.gemini/harness-mini/reminder.py` |
| `src/statusline.py` | Two-line status line (runs on `/usr/bin/python3`, independent of Homebrew `node`): red `! <reason>` harness alert on detectable breakages (rule >24KB cap or cut `AGENTS.md`, ~20k-token always-on estimate, broken `hooks.json` or missing hook scripts, skipped reminder or lost compaction in recent `transcript.jsonl`), model/effort, folder, subagents, cache hit, context; git branch, 8-char session ID, Google quota. | `~/.gemini/harness-mini/statusline.py` |
| `src/skills/blindreview/` | Skill: entry point (`blind review` and `high review` triggers) for order-based acceptance review. | `~/.gemini/config/skills/blindreview/` |
| `src/skills/rqw-gate/` | Skill: single-reviewer acceptance procedure (`self` subagent on `flash`, reads `transcript_full.jsonl`, `1 + 1` delta cap without `settled`). | `~/.gemini/config/skills/rqw-gate/` |
| `src/skills/rqw-skill-design/` | Skill: create, analyze (read-only), edit, and optimize agent skills using verbatim local `agentskills.io` guides in `references/`. | `~/.gemini/config/skills/rqw-skill-design/` |
| `src/skills/lplan/` | Skill: numbered proposal-based pre-implementation planning with validated HTML fold-outs via `scripts/render.js` (adapted from `lucasmeijer/lucas-skills`). | `~/.gemini/config/skills/lplan/` |
| `src/skills/inline-procedure/` | Skill: compact inline `text` procedure diagrams for explaining processes and logic (`evals/` stays in repo only). | `~/.gemini/config/skills/inline-procedure/` |
| `src/hooks.json` | Registers the hook as `harness-mini-reminder`. | merged into `~/.gemini/config/hooks.json` |
| `src/settings.json` | The owner's agy settings, the same on every machine: `statusLine`, `"queuedMessages": "send-immediately"`, permissions, look, voice. No model: the choice of the model stays with the machine. | merged into `~/.gemini/antigravity-cli/settings.json` |
| `install.manifest.json` | What goes where: `files`, `config`, `remove`, and `env`. | not installed |
| `install.js` | Self-contained journaled installer for this Mac. | not installed |

A `config` fragment sets its top-level keys in the user's JSON file; every other key stays. One fragment per file.
`{gemini}` in a fragment is the path of `~/.gemini`.
`remove` deletes retired files from `~/.gemini` and removes their parent folder if it becomes empty.
`env` is `AGY_CLI_AUTO_COMPACT_OVERRIDE=400K`: the installer writes it to `~/.zshrc`.

Nothing else is touched.

## Install and update on the Mac

```
node install.js
```

Edit files in `src/` only, then run the installer again. Never edit the installed copies.

## Facts about agy that the code relies on

Checked on agy on the Mac.
- The hook runs before every model call, in subagents too. A subagent has an empty `lastUserInput`.
- `invocationNum` is 0 at the start of a turn. It is also 0 when a subagent result wakes the agent.
- On a new owner message the transcript step `initialNumSteps - 1` has the type `USER_INPUT`.
- Compaction appends a `CHECKPOINT` step to `transcript.jsonl`; untruncated messages live in `transcript_full.jsonl` next to it.
- A hook that fails or prints `{}` changes nothing.
- `ESC CR` inserts a new line in the prompt.
- `statusLine` auto-disables for the session after 30 consecutive non-zero exits, so `src/settings.json` wraps it to drain stdin and exit 0 on runtime errors.
