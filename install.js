#!/usr/bin/env node
// Puts harness-mini into Antigravity CLI on this machine. Run again after every change in src/: it is safe to repeat.
// What goes where is written in install.manifest.json. The install is the one the VS Code extension uses on Windows.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { installHarness } = require("./vscode/index.js");

const zshrc = path.join(os.homedir(), ".zshrc");

async function main() {
	const { env } = await installHarness({ sourceDir: __dirname, agentDir: path.join(os.homedir(), ".gemini"), log: console.log });
	// The environment of the manifest goes into the shell profile.
	const old = fs.existsSync(zshrc) ? fs.readFileSync(zshrc, "utf8") : "";
	let shell = old;
	for (const [name, value] of Object.entries(env)) {
		const line = "export " + name + "=" + value;
		if (!shell.includes(line)) shell += (shell && !shell.endsWith("\n") ? "\n" : "") + line + "\n";
	}
	if (shell !== old) fs.writeFileSync(zshrc, shell);
	console.log("harness-mini installed. Restart agy and open a new terminal.");
}

main().catch(error => {
	console.error(error.message);
	process.exitCode = 1;
});
