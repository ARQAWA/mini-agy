#!/usr/bin/env node
// Puts harness-mini into Antigravity CLI. Run again after every change in src/: it is safe to repeat.
const fs = require("fs");
const os = require("os");
const path = require("path");

const src = path.join(__dirname, "src");
const gemini = path.join(os.homedir(), ".gemini");
const home = path.join(gemini, "harness-mini");
const hooksFile = path.join(gemini, "config", "hooks.json");
const settingsFile = path.join(gemini, "antigravity-cli", "settings.json");
const zshrc = path.join(os.homedir(), ".zshrc");
const compactLine = "export AGY_CLI_AUTO_COMPACT_OVERRIDE=400K";

const readJson = file => (fs.existsSync(file) && fs.readFileSync(file, "utf8").trim() ? JSON.parse(fs.readFileSync(file, "utf8")) : {});
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
const run = script => `node "${path.join(home, script)}"`;

// 1. Rules.
fs.copyFileSync(path.join(src, "AGENTS.md"), path.join(gemini, "AGENTS.md"));

// 2. Scripts and the reminder text.
fs.mkdirSync(home, { recursive: true });
for (const name of ["reminder.js", "reminder.md", "statusline.js"]) {
	fs.copyFileSync(path.join(src, name), path.join(home, name));
}

// 3. The reminder hook. Other hooks in the file stay.
fs.mkdirSync(path.dirname(hooksFile), { recursive: true });
const hooks = readJson(hooksFile);
hooks["harness-mini-reminder"] = { PreInvocation: [{ type: "command", command: run("reminder.js"), timeout: 10 }] };
writeJson(hooksFile, hooks);

// 4. Two settings. Other settings stay.
const settings = readJson(settingsFile);
settings.queuedMessages = "send-immediately";
settings.statusLine = { type: "command", command: run("statusline.js"), enabled: true };
writeJson(settingsFile, settings);

// 5. The compaction threshold.
const shell = fs.existsSync(zshrc) ? fs.readFileSync(zshrc, "utf8") : "";
if (!shell.includes(compactLine)) {
	fs.writeFileSync(zshrc, shell + (shell && !shell.endsWith("\n") ? "\n" : "") + compactLine + "\n");
}

console.log("harness-mini installed. Restart agy and open a new terminal.");
