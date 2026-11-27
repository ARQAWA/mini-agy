# harness-mini

The owner's working rules for Google Antigravity CLI (`agy`). Ported from OMP Lite. Only `agy` is supported.

## Map

| File | What it is | Where it is installed |
| --- | --- | --- |
| `src/AGENTS.md` | The rules. Always in the system prompt, for the main agent and subagents. | `~/.gemini/AGENTS.md` |
| `src/reminder.md` | The reminder: Communication and Workflow. | `~/.gemini/harness-mini/reminder.md` |
| `src/reminder.js` | Hook `PreInvocation`. Puts the reminder before the model once per owner message. Skips subagents. | `~/.gemini/harness-mini/reminder.js`, registered in `~/.gemini/config/hooks.json` as `harness-mini-reminder` |
| `src/statusline.js` | The status line. | `~/.gemini/harness-mini/statusline.js`, registered in `settings.json` as `statusLine` |
| `install.js` | The installer. | not installed |

The installer also sets:
- `"queuedMessages": "send-immediately"` in `~/.gemini/antigravity-cli/settings.json`.
- `export AGY_CLI_AUTO_COMPACT_OVERRIDE=400K` in `~/.zshrc`.

It touches nothing else.

## Install and update

```
node install.js
```

Edit files in `src/` only, then run the installer again. Never edit the installed copies.

## Facts about agy that the code relies on

Checked on agy 1.5.18 with a live run.
- The hook runs before every model call, in subagents too. A subagent has an empty `lastUserInput`.
- `invocationNum` is 0 at the start of a turn. It is also 0 when a subagent result wakes the agent.
- On a new owner message the transcript step `initialNumSteps - 1` has the type `USER_INPUT`.
- A hook that fails or prints `{}` changes nothing.

## Not here yet

- Review: skills `blindreview`, `highreview`, `reviewer` and the agent `acceptor`.
- The Windows VDI plugin.
