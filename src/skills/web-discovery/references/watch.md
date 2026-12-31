# Watch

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
5. `entries` hold his clicks (`WD ` lines, `ts` gives waiting); `requests` hold the last 200 site answers (method, address without query, status). The recorder keeps no typed values: ask him for a choice that matters. A click in another tab is not recorded: ask about the gap.
6. Remove `<RUN_DIR>`. Write the route file from the recording, then run the clean walk via **Run**.
