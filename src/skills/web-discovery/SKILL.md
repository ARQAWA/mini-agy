---
name: web-discovery
description: "Explore a live site for the best route to a goal, or record the owner's own walk, and leave a checked route file. Starts only by the owner's order."
disable-slash-command: true
---

# Web discovery

Just opening or reading a page, or talk about these words, is not this. The project has its own discovery skill for this site: use that one. Otherwise close this and go on with his message.

The result is a route: facts, not a click log. When it is ready, stop: a skill, a script or an autotest from it is his separate order.

## Limits

They bind you and the worker.
- **Look freely:** pages, menus, forms, search, temporary filters that save nothing.
- **Stop before** anything that changes data (the cart too), submits a form with consequences, changes settings or costs money, and before anything whose consequence is unclear. Each needs his `"да"` for exactly that action. Free is not harmless.
- Login, captcha, a code from a message: he does it himself. HTTP 429 or a block: stop, never retry around it.
- Never store or repeat passwords, codes, tokens or payment data. Name the field, not its value. Collect only what the goal needs.

## Browser

- Only the owner's Chrome via OMP browser relay: `browser.open({ name, app: "relay" })` opens your own new tab with his logins. Never take, move or close his tabs.
- If `browser.open({ app: "relay" })` fails (relay not installed or not connected): ask the owner to install it (`omp browser-relay install`) and **refuse to proceed until it is installed**. Never fall back to another method and never auto-restart Chrome without `"да"`.

## Run

1. Goal, start page and the sign of success come from his words; ask only for what is missing. If a file for this goal is already in `~/web-discovery/`, start from it.
2. Prepare a temp config disabling OMP's chat reminder:
   ```bash
   CFG_DIR="$(mktemp -d /tmp/wd-no-reminder-XXXXXX)"
   CFG="$CFG_DIR/no-reminder.json"
   printf '{"disabledExtensions":["extension-module:rqw-system-core"]}\n' > "$CFG"
   UUID="$(uuidgen | tr '[:upper:]' '[:lower:]')"
   ```
3. `"Смотри, как я делаю"`: first run **Watch**. If he only wants his walk recorded, write the route from the recording, then delegate the clean walk.
4. Launch ONE background `omp -p` worker (never pass `--tools`, which disables `eval`/`browser` preludes; omit timeouts):
   ```bash
   omp -p --session-id "$UUID" --agent-name sub --config "$CFG" --model anthropic/claude-sonnet-5-6:medium "<prompt>"
   ```
   Use the owner-named model if given; if refused or unavailable, tell him, no substitute. Pass the goal, start page, sign of success, exact `app: "relay"`, his `"да"` if there is one, the recording if there is one, the route path `~/web-discovery/<site>/<goal>.md`, and tell the worker to follow **Limits**, **Browser**, and **Walk** below. Wait for reactive wakeup (do not poll).
5. If the worker stopped because relay is missing, run `rm -rf "$CFG_DIR"`, ask the owner to run `omp browser-relay install` and stop. If it stopped before a consequential action, tell him what the button does and what follows, and ask for that one action. After his `"да"`, resume the same session:
   ```bash
   omp -p --resume "$UUID" --agent-name sub --config "$CFG" --model anthropic/claude-sonnet-5-6:medium "<his да and next step>"
   ```
6. Check the route file against the worker's evidence and his goal; send any gap back with `--resume "$UUID"`. Run `rm -rf "$CFG_DIR"`. Reply in a few lines: the best route and why, where he is needed, what is unknown, the path of the file.

## Walk

1. Open your own tab with `browser.open({ name, app: "relay" })`. On error, report relay failure and stop.
2. Look for the ways to the goal: `observe`, `form`, menus, direct URLs, and `requests()` for what the page itself calls. Compare them by steps, waiting and risk.
3. For each step learn when the control is ready: visible is not ready, check `isEnabled` and what it waits for. Wait for that sign, never for a fixed pause.
4. Take the best route, cut the needless steps, write the file.
5. **Clean walk:** a new tab, from the start, only by the file, once, up to the first action that needs his `"да"`. A step broke: fix the file and walk again. No other repeats.
6. Close your tabs. Return the path of the file, what the clean walk showed at each step, and the action you stopped before.

## Watch

Start ONE background `omp -p` process (`--no-session --agent-name sub --config "$CFG"`, no `--tools`, no timeouts) running OMP's Watch cell so the persisted tab stays open while the owner clicks:
1. Create `RUN_DIR="$(mktemp -d /tmp/wd-watch-XXXXXX)"`.
2. In the background `omp -p` session, run one `eval` (`language: "js"`, `timeout: 0`) cell:
   ```js
   const { existsSync } = await import("node:fs");
   const tab = await browser.open({ name: "watch", app: "relay", persist: true });
   await tab.addInitScript(`(() => {
     const log = console.debug.bind(console);
     const note = (act, event) => {
       if (!event.isTrusted) return;
       const from = event.composedPath()[0];
       const el = from.closest?.("a,button,input,select,textarea,label,summary,[role],[onclick]") ?? from;
       const field = act === "submit" || el.isContentEditable || el.matches?.("input,select,textarea");
       log("WD " + JSON.stringify({
         act, page: location.origin + location.pathname, tag: el.localName, role: el.getAttribute?.("role"), type: el.type,
         id: el.id, testid: el.dataset?.testid, name: el.getAttribute?.("aria-label") ?? el.labels?.[0]?.innerText ?? el.name,
         text: field ? undefined : el.innerText?.trim().slice(0, 80).replace(/^\\d$/, "#"),
       }));
     };
     for (const act of ["click", "change", "submit"]) addEventListener(act, event => note(act, event), true);
   })()`);
   await tab.console();
   await tab.goto("<start page>");
   while (!existsSync("<RUN_DIR>/done")) await new Promise(r => setTimeout(r, 1000));
   const entries = (await tab.console()).entries.filter(e => String(e.text ?? "").includes("WD "));
   const requests = await tab.requests();
   await browser.close({ name: "watch" });
   print(JSON.stringify({ entries, requests }, null, 2));
   ```
   If `browser.open` fails, print the error and stop; ask the owner to install `omp browser-relay install` and refuse to proceed.
3. Ask the owner to walk in that Chrome tab and say when he is done.
4. When he says done, create `<RUN_DIR>/done` (`touch "<RUN_DIR>/done"`). Wait for the background `omp -p` to finish via reactive wakeup.
5. `entries` hold his clicks (`WD ` lines, `ts` gives waiting); `requests` hold the last 200 site answers (method, address without query, status). Open an answer body only when the goal needs it, never on a login or payment page. The recorder keeps no typed values: ask him for a choice that matters. A click in another tab is not recorded: ask about the gap.
6. Remove `<RUN_DIR>`. Write the route file from the recording, then run the clean walk via **Run**.

## Route file

`~/web-discovery/<site>/<goal>.md`, in his language, never in the project:
- goal, date, `app: "relay"`, start state (login, region, what must be there), sign of success;
- the route: per step the page, the control (role and name, then a stable selector), when it is ready, what follows, how long it took;
- required fields, forks, errors seen and their cause;
- actions that need his `"да"` and what each does;
- why this route is the best, what was cut, where a person is needed, what can be automated;
- checked by the clean walk, and unknown.
