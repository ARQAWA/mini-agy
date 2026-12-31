# harness-mini

The owner's working rules for Google Antigravity CLI (`agy`). Ported from OMP Lite. Only `agy` is supported.
The GitHub repository is `ARQAWA/mini-agy`.

## Map

| File | What it is | Where it is installed |
| --- | --- | --- |
| `src/AGENTS.md` | The rules (including `<workflow>`, `<delegation>`, `<control_words>`, and hard bans). Always in the system prompt, for the main agent and subagents. | `~/.gemini/AGENTS.md` |
| `src/reminder.md` | The reminder: Communication and Workflow. | `~/.gemini/harness-mini/reminder.md` |
| `src/reminder.py` | Hook `PreInvocation` (runs on `/usr/bin/python3`, independent of Homebrew `node`). Exits `{}` when `HARNESS_MINI_HEADLESS=1`; otherwise injects the reminder once per `USER_EXPLICIT` message (including mid-turn) and restores chronological owner/agent dialog via `talk.py` plus `PLAN.md` pointer and `git status` after compaction (`CHECKPOINT`). Skips subagents. | `~/.gemini/harness-mini/reminder.py` |
| `src/pre_tool_guard.py` | Hook `PreToolUse` on `run_command`, `invoke_subagent`, `swarm`, `browser_*`, and `*chrome-devtools*` (runs on `/usr/bin/python3`). Blocks `git add -A/--all`, `--print-timeout`, `hydrogen`/`carbon` models, and built-in browser tools/subagent. | `~/.gemini/harness-mini/pre_tool_guard.py` |
| `src/statusline.py` | Two-line status line (runs on `/usr/bin/python3`, independent of Homebrew `node`): red `! <reason>` harness alert on detectable breakages (`AGENTS.md` missing/cut, rule files `>24KB`, missing/broken `reminder.md` or harness hooks, skipped reminder or lost compaction in recent `transcript.jsonl`), model/effort, folder, subagents, cache hit, context; git branch, 8-char session ID, Google quota. | `~/.gemini/harness-mini/statusline.py` |
| `src/talk.py` | Shared `/usr/bin/python3` transcript parser and CLI (`--mode talk\|order`) used by `reminder.py`, `continue`, `tribunal`, `council`, and `lplan`. | `~/.gemini/harness-mini/talk.py` |
| `src/skills/dev-manifest/` | Hidden skill (`disable-slash-command: true`): owner's development manifest (`evals/` stays in repo only). | `~/.gemini/config/skills/dev-manifest/` |
| `src/skills/test-principles/` | Hidden skill (`disable-slash-command: true`): owner's testing manifest (`evals/` stays in repo only). | `~/.gemini/config/skills/test-principles/` |
| `src/skills/tribunal/` | Hidden skill (`disable-slash-command: true`, `SKILL.md`, `judge.md`): read-only acceptance review of finished work with Google (`invoke_subagent`) and Claude/GPT (`omp -p`) (`evals/` stays in repo only). | `~/.gemini/config/skills/tribunal/` |
| `src/skills/council/` | Hidden skill (`disable-slash-command: true`, `SKILL.md`, `advisor.md`): read-only pre-build advice / consensus with Google (`invoke_subagent`) and Claude/GPT (`omp -p`) (`evals/` stays in repo only). | `~/.gemini/config/skills/council/` |
| `src/skills/continue/` | Hidden skill (`disable-slash-command: true`): session reread (`WhatIsLeft`) on `Gemini Helium (High)` via `talk.py` (`evals/` stays in repo only). | `~/.gemini/config/skills/continue/` |
| `src/skills/rqw-skill-design/` | Hidden skill (`disable-slash-command: true`, `SKILL.md`, `references/best-practices.md`, `references/run-evals.md`, `scripts/run.js` on `bun`): create, analyze, edit, and optimize agent skills (`evals/` stays in repo only). | `~/.gemini/config/skills/rqw-skill-design/` |
| `src/skills/lplan/` | Skill (`SKILL.md`, `fallback-render.html`, `scripts/render.js`, `spec.md`, `check.md`): proposal-based pre-implementation planning with chat cards, graphite-gold Russian HTML, and `PLAN.md` spec + `Gemini Helium (High)` check (`evals/` stays in repo only). | `~/.gemini/config/skills/lplan/` |
| `src/skills/inline-procedure/` | Skill: compact inline `text` procedure diagrams for explaining processes and logic (`evals/` stays in repo only). | `~/.gemini/config/skills/inline-procedure/` |
| `src/skills/web-discovery/` | Hidden skill (`disable-slash-command: true`, `SKILL.md`, `references/watch.md`): live site route discovery strictly via `omp -p` browser relay (`app: "relay"`) (`evals/` stays in repo only). | `~/.gemini/config/skills/web-discovery/` |
| `src/hooks.json` | Registers `harness-mini-reminder` (`PreInvocation`) and `harness-cli-safety` (`PreToolUse`: `run_command` group and `invoke_subagent\|swarm\|browser_.*\|.*chrome-devtools.*` group). | merged into `~/.gemini/config/hooks.json` |
| `src/settings.json` | The owner's portable agy settings: `statusLine`, `"queuedMessages": "send-immediately"`, permissions, look, voice. No model or OS-specific sandbox key. | merged into `~/.gemini/antigravity-cli/settings.json` |
| `install.manifest.json` | What goes where: `files`, `config`, `remove`, and `env`. | not installed |
| `install.js` | Self-contained journaled installer for this Mac. | not installed |
| `AGENTS.md` | Repo-only sync instruction (`обнови` / `синхронизируй`: runs `git pull --ff-only origin main` and `node install.js`). | not installed |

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
- The PreInvocation hook runs before every model call, in subagents too. A subagent has an empty `lastUserInput`.
- `invocationNum` is 0 at the start of a turn. It is also 0 when a subagent result wakes the agent.
- Owner messages have `type: "USER_INPUT"` and `source: "USER_EXPLICIT"`; `reminder.py` scans backwards from the latest `USER_EXPLICIT` step to check whether a `SYSTEM_SDK` reminder or compaction context already follows it.
- Compaction appends a `CHECKPOINT` step to `transcript.jsonl`; untruncated messages live in `transcript_full.jsonl` next to it.
- A hook that fails or prints `{}` changes nothing.
- `ESC CR` inserts a new line in the prompt.
- `statusLine` auto-disables for the session after 30 consecutive non-zero exits, so `src/settings.json` wraps it to drain stdin and exit 0 on runtime errors.
