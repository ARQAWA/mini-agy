# harness-mini

The owner's working rules for Google Antigravity CLI (`agy`). Ported from OMP Lite. Only `agy` is supported.
The GitHub repository is `ARQAWA/mini-agy`.

## Map

| File | What it is | Where it is installed |
| --- | --- | --- |
| `src/AGENTS.md` | The rules. Always in the system prompt, for the main agent and subagents. | `~/.gemini/AGENTS.md` |
| `src/reminder.md` | The reminder: Communication and Workflow. | `~/.gemini/harness-mini/reminder.md` |
| `src/reminder.js` | Hook `PreInvocation`. Puts the reminder before the model once per owner message. Skips subagents. | `~/.gemini/harness-mini/reminder.js` |
| `src/statusline.js` | The status line. | `~/.gemini/harness-mini/statusline.js` |
| `src/skills/blindreview/` | Skill: acceptance review of finished work against the owner's words. | `~/.gemini/config/skills/blindreview/` |
| `src/skills/rqw-gate/` | Skill: the review procedure. `lost.md` and `extra.md` are the texts of the two reviewers, `self` subagents on tier `flash`. | `~/.gemini/config/skills/rqw-gate/` |
| `src/skills/rqw-contract/` | Skill: interview, contract, freeze, work and acceptance by the contract. | `~/.gemini/config/skills/rqw-contract/` |
| `src/skills/rqw-qa/` | Skill: a tester task in three stages with contracts. | `~/.gemini/config/skills/rqw-qa/` |
| `src/hooks.json` | Registers the hook as `harness-mini-reminder`. | merged into `~/.gemini/config/hooks.json` |
| `src/settings.json` | The owner's agy settings, the same on every machine: `statusLine`, `"queuedMessages": "send-immediately"`, permissions, look, voice. No model: the choice of the model stays with the machine. | merged into `~/.gemini/antigravity-cli/settings.json` |
| `install.manifest.json` | What goes where: `files`, `config`, `env`, and `vscode.files` for the extension build. | not installed |
| `install.js` | The installer for this Mac. | not installed |
| `vscode/` | The VS Code extension `arqawa.agycli` for the Windows VDI. | Marketplace |
| `dev/build.js` | Builds the extension folder for packaging. | not installed |
| `dev/VDI.md` | The launch rule, the facts about the VDI and the lessons of PCLI, CCLI and ompcli. | not installed |

A `config` fragment sets its top-level keys in the user's JSON file; every other key stays. One fragment per file.
`{gemini}` in a fragment is the path of `~/.gemini`.
`env` is `AGY_CLI_AUTO_COMPACT_OVERRIDE=400K`: the Mac installer writes it to `~/.zshrc`, the extension sets it in the tab.

Nothing else is touched.

## Install and update on the Mac

```
node install.js
```

Edit files in `src/` only, then run the installer again. Never edit the installed copies.

## The Windows VDI extension

`ARQAWA AGYCLI` (`arqawa.agycli`) runs `agy` in VS Code tabs on the Windows VDI. It is `arqawa.ompcli` of OMP Lite with OMP taken out: the same tab launch, the same install, the same `Update`.
Read `dev/VDI.md` before any change in `vscode/`.

| Command | What it does |
| --- | --- |
| `AGY CLI: New Tab` | Installs the harness when it differs, then opens `agy` in a tab `AGY N`. |
| `AGY CLI: New Terminal Tab` | Git Bash with `agy` in `PATH`, tab `AGY terminal N`. |
| `AGY CLI: Update` | Takes the head of `main` of this repository from GitHub and installs the harness. |
| `AGY CLI: Update AGY` | Downloads the latest `agy.exe` of the vendor into the extension folder. |

- The VSIX carries `runtime/agy.exe`, pinned in `vscode/runtime.json` by URL, size and SHA-512, and a copy of the harness in `payload/`.
- A tab starts the program one way only: `node-pty` of VS Code -> PowerShell -> Git Bash -> `agy.exe`.
- Before a command the extension checks Windows x64, Git Bash at `C:\Program Files\Git\bin\bash.exe` and `node-pty` inside VS Code. It installs none of them, it names the reason.
- Activation only registers the commands.
- The harness is installed by the manifest with a journal: a failed install is rolled back.
- `Update` unpacks the archive inside the extension host. It refuses when `runtime.json` in `main` differs from the installed one: `AGY CLI bootstrap changed. Update AGY CLI in Marketplace.` Other differences in `vscode/` install the harness and show `A newer AGY CLI is in Marketplace.`
- `Update AGY` reads the release manifest of the vendor (`latest` in `runtime.json`), downloads the program, checks its SHA-512, puts it into `runtime/<version>/` and writes the pointer `runtime/current.json`. The bundled program stays as it is. A new version of the extension starts from its own bundled program again.
- The tab sets `AGY_CLI_DISABLE_AUTO_UPDATE=true`: `agy` does not replace itself.
- Both updates refuse while an AGY tab of the window is open. Run them with one VS Code window.
- With a proxy all network goes through `curl.exe` from `System32`. The proxy is the setting `http.proxy`, else the environment of VS Code.
- Shift+Enter inserts a new line in an AGY tab.
- Every step and every error goes to the output channel `AGY CLI`.
- The hook and the status line need `node` in `PATH` on the VDI.

### Release

Only through the Marketplace, only on the owner's word. A change in `vscode/` reaches the VDI only with a new version; a change in `src/` reaches it through `Update`.

1. Raise `version` in `vscode/package.json`. Commit and push `main`: the builder refuses a dirty tree.
2. `node dev/build.js` stages `dist/agycli`; `payload/.revision` is the commit.
3. In `dist/agycli`: `npx --yes @vscode/vsce@latest package --target win32-x64 --no-dependencies --skip-license --out ../agycli-<version>-win32-x64.vsix`
4. Check the VSIX: `extension/payload/.revision` equals `git rev-parse HEAD`; `extension/package.json` has the version; `extension/runtime/agy.exe` has the pinned size.
5. Publish as the skill `release-ompcli-vsix` does, with the token of the Azure CLI login. Never print the token.
6. Validation takes 12-25 minutes. Until it ends the version is absent from every query. Check with `curl` and the query of that skill for `arqawa.agycli`: the version, `win32-x64`, `validated`.
7. Say in the report: not checked on the Windows VDI.

## Facts about agy that the code relies on

Checked on agy 1.5.18 with a live run on the Mac.
- The hook runs before every model call, in subagents too. A subagent has an empty `lastUserInput`.
- `invocationNum` is 0 at the start of a turn. It is also 0 when a subagent result wakes the agent.
- On a new owner message the transcript step `initialNumSteps - 1` has the type `USER_INPUT`.
- A hook that fails or prints `{}` changes nothing.
- `ESC CR` inserts a new line in the prompt.
