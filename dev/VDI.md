# Windows VDI: launch rule, facts and lessons

Read this file before any change in `vscode/`.
It holds what is known about the owner's Windows VDI and what the three older extensions taught: PCLI (`arqawa.pcli`, Pi), CCLI (`arqawa.ccli`, Codex) and ompcli (`arqawa.ompcli`, OMP).
Every fact has a label. A guess is never written as a fact.

Labels:

- **seen**: the owner saw it on the VDI;
- **mac**: seen on the Mac with a live `agy` 1.5.18;
- **code**: the code or the vendor documentation says so, nobody saw it on the VDI;
- **guess**: nobody checked;
- **refuted**: was believed, a check showed the opposite.

Collected 2026-11-27 from: all OMP sessions about the VDI, the history of `omp-lite` (its `dev/VDI.md`, `dev/DECISIONS.md`, the module `rqw-windows-pack`), the history of PCLI (`~/ai-project/my-pi/pcli-vscode`) and CCLI (`~/Documents/ChatGPT/my-codex-harness/codex-cli-vscode`), the Antigravity documentation and the strings of the Windows `agy.exe` 1.5.18.
The agent never runs anything on the VDI. The owner checks it himself and runs no experiments there: he installs the extension, opens a tab and sends a screenshot.

## Launch rule

**The extension starts the program one way only:**

```text
node-pty of VS Code
  -> powershell.exe -NoLogo -NoProfile -Command "& 'C:\Program Files\Git\bin\bash.exe' --login -i -c '<command>'"
     -> Git Bash
        -> agy.exe
```

1. `node-pty` is the one of VS Code itself: `<appRoot>/node_modules.asar/node-pty`, else `<appRoot>/node_modules/node-pty`.
2. `<command>` is a line for bash. Every argument is in single quotes. A quote inside an argument is written `'\''`.
3. The whole `<command>` is in single quotes for PowerShell. Every quote inside is doubled.
4. Paths use forward slashes only: `C:/Users/x/file`. The parser of Git Bash folds a doubled backslash.
5. No double quotes in `<command>`: PowerShell 5.1 does not hand them on.
6. Secrets go through the environment only, never through the command line.
7. No second bash and no wrapper file in front of the program.

**Forbidden:** `child_process.spawn`, `exec`, `execFile` for a program of the extension.
The extension host itself starts one program only: `curl.exe` from `System32` (seen: it works). Installing the harness, unpacking an update and downloading a new `agy.exe` all run inside the extension host.

Carriers in the code: `psArgs`, `words`, `restoreEnv`, `openTab` in `vscode/index.js`.
The form is copied from `omp-lite/src/modules/rqw-windows-pack/vscode/index.js`, which copied `makePty` of PCLI.

## What is known about the VDI

1. **seen**: Windows 11, no administrator rights, no WSL. Git Bash works at `C:\Program Files\Git\bin\bash.exe`.
2. **seen**: the owner has no terminal of his own there. All he can do is run a command of the extension. So install, update and diagnostics are commands or live in the tab.
3. **seen**: PCLI and ompcli work. `pi.exe` and `omp.exe` start by the launch rule from the extension folder `%USERPROFILE%\.vscode\extensions\<id>-<version>-win32-x64\`.
4. **seen**: the VDI denies the file `bun.exe`: `spawn EPERM` from the extension host, `bash: .../runtime/bun.exe: Permission denied` through the chain. The rule that tells `bun.exe` from `omp.exe` is unknown. Nobody looked at the logs of AppLocker, WDAC or Defender.
5. **seen**: `curl.exe` from `System32`, started directly by the extension host, works: files were downloaded through it.
6. **seen**: Node `fetch` in the extension host failed with `fetch failed`. **code**: it reads neither `http.proxy` nor the proxy environment.
7. **guess** (told by a Pi agent on the VDI): VS Code is started by `vsc.cmd`. It raises a local proxy on `127.0.0.1:8317` and sets `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`, `NODE_USE_ENV_PROXY=1`. The VS Code setting `http.proxy` is empty. Direct internet is closed.
8. **seen**: `Update` of ompcli answered `OMP CLI bootstrap changed` on the VDI. **code**: that answer comes after the call to `api.github.com`, the download from `codeload.github.com` and the unpacking, so all three passed.
9. **seen**: CCLI worked on the VDI. **code**: its `codex.exe` is put into the extension folder by npm after the install. So a program written into the extension folder later also starts.
10. **seen**: `bash: no job control` lines in a tab are noise of the chain. They break nothing.
11. **seen**: Shift+Enter did not insert a new line in the OMP tab until the extension sent a sequence for it.
12. **seen**: Ctrl+V pastes text, not a picture. In PCLI the wheel scrolled the input history, in CCLI the chat.
13. **seen**: after `terminal.integrated.enableKittyKeyboardProtocol` was turned off the terminal worked.
14. **seen**: OMP picked up an AWS SSO token of the VDI. A CLI finds the credentials that lie around there.
15. **seen** (owner's words): Node.js is installed on the VDI, version 24 or 25.
16. **guess**: the VDI versions of Windows, VS Code, `node-pty` and Git for Windows. Nobody wrote them down.

## agy on Windows

1. **code**: `agy.exe` is one Go program, 245 MB, signed by Google LLC. It holds the language server. **guess**: it runs from any folder without `agy install`; that command only edits `PATH` and shell profiles.
2. **code**: the vendor publishes the latest release as `{version, url, sha512}` at the address in `vscode/runtime.json`, key `latest`. Its own installer reads the same file.
3. **code**: at start `agy` spawns a background copy of itself that replaces its own file. `AGY_CLI_DISABLE_AUTO_UPDATE=true` turns it off. The tab sets it: only `Update AGY` replaces the program.
4. **code**: `agy` runs hook and status line commands through `cmd.exe /c`. The harness commands carry no quotes: with quotes around the path the status line failed on the VDI. The hook is `node ../harness-mini/reminder.js`, the status line is `node <path with forward slashes>/statusline.js`.
5. **code**: `agy` runs the agent's shell commands in PowerShell, not in Git Bash.
6. **code**: `agy` reads `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY`. **guess**: it trusts the certificates of the Windows store.
7. **code**: sign-in opens the default browser and waits on a loopback port. The token goes to the Windows Credential Manager.
8. **code**: on first use `agy` unpacks its own `rg` into the user's cache folder and starts it. When that is denied it falls back to a slower search.
9. **mac**: `ESC CR` (Alt+Enter), `LF` (Ctrl+J) and `ESC[13;2u` each insert a new line in the prompt. **code**: Alt+Enter is a documented new-line key of `agy`. The extension binds Shift+Enter to `ESC CR`. **guess**: the Windows console hands `ESC CR` on to `agy` as Alt+Enter.
10. **mac**: `settings.json` keeps the keys the harness sets; `agy` sorts the file at start.
11. **code**: on Windows the same tree lives in `%USERPROFILE%\.gemini`: the documentation names `%USERPROFILE%\.gemini\config\config.json` and `%USERPROFILE%\.gemini\antigravity-cli\log`. The extension installs the harness there.

## Lessons and where they live

| Lesson from the history | In this extension |
| --- | --- |
| ompcli 0.0.3 downloaded its programs at first start and fell on the network and on `spawn EPERM` | `agy.exe` ships inside the VSIX; the first tab needs no network |
| A direct start of a program from the extension host gave `spawn EPERM` | the launch rule above |
| The error text did not name the program; three versions went out blind | the tab is the program's own terminal: a refusal of bash names the path; the path also goes to the output channel |
| Popups left no trace | output channel `AGY CLI`: every install step, tab start and exit, every update step, every error with its stack |
| `bun.exe` was needed only to merge settings; the VDI denied it | no helper program: install, tar.gz and JSON merge run in the extension host |
| `fetch failed` behind the proxy | with a proxy all network goes through `curl.exe`; the proxy is `http.proxy`, else the environment of VS Code |
| A proxy password in a command line or a file | the proxy goes through the environment only (`AGYCLI_*` copies) |
| The profile of Git Bash may set its own proxy or wipe the environment | the tab command unsets the lowercase proxy variables and restores the managed ones after the profile |
| `Update` refused forever: VS Code adds `__metadata` to the installed `package.json` | `package.json` is compared without `__metadata` |
| `Update` refused after a comment-only commit | `Update` refuses only when `runtime.json` differs; any other difference installs the harness and shows a note |
| An interrupted install left a pointer to files that were not there | journal with backups; removing the journal is the commit; rollback runs before a pointer is read |
| An interrupted download blocked the next attempt | every download has a name of its own and is removed in `finally` |
| An equal revision ended `Update` early; a lost file never came back | an equal revision is installed again |
| A tab closed while loading left a record that blocked `Update` | a tab closed while loading starts nothing and leaves nothing |
| Old versions left files behind | the storage is cleaned by a short list before the first command of a window; `Update AGY` drops older downloads |
| A damaged program printed its error inside an open tab | the size is checked before the terminal is created |
| Shift+Enter sent a plain Enter | key binding in `vscode/package.json`, active only in tabs of this extension |
| The Marketplace name was changed without an order | id `arqawa.agycli`, name `ARQAWA AGYCLI`, commands and keys are changed only on the owner's word |
| A guess was written down as the cause, two broken versions went out | the labels of this file |
| Tests on the Mac do not see the VDI | every release says: not checked on the VDI |
| A file on the desktop instead of the Marketplace | delivery only through the Marketplace |
| Marketplace: 12-25 minutes of validation, the same version is refused | see `README.md`, section Release |

Dropped on purpose, by the owner's decisions for PCLI and ompcli: locks between windows, a local server, licences, a Marketplace description.
`Update` and `Update AGY` are run with one VS Code window and no AGY tabs.

## Not checked on the VDI

The owner ran the extension on the VDI on 2026-11-28: after `Update` with the commands without quotes he wrote that everything works. The items below were not reported one by one.

1. **Whether the VDI lets `agy.exe` start.** The chain is proven for `pi.exe` and `omp.exe` only. A refusal looks like `bash: .../runtime/agy.exe: Permission denied` in the tab.
2. Whether `node` starts from `cmd.exe` under `agy`. If not, the reminder and the status line are silent; the tab still works.
3. Whether the proxy lets through the hosts of Google: sign-in, the model, the release manifest and `storage.googleapis.com` for `Update AGY`.
4. Whether the browser sign-in comes back to `agy` on the loopback port.
5. Whether Shift+Enter inserts a new line, whether the wheel scrolls the chat, whether Alt+V pastes a picture.
6. Whether the VDI lets the unpacked `rg` start.
7. Whether a program downloaded by `Update AGY` starts. CCLI suggests it does (fact 9 above).

## A failure on the VDI: what to send

1. A screenshot of the tab: the last lines name the program and the reason.
2. `View: Output`, channel `AGY CLI`: the steps and the error with its stack.

PowerShell turns every exit code of the program into `1`. The reason is in the text, not in the code.
