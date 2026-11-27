"use strict";

// Builds the extension folder `dist/agycli` for packaging: the extension files, the harness copy and agy.exe.
// Run: node dev/build.js

const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const dist = path.join(root, "dist", "agycli");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

function copy(from, to) {
	fs.mkdirSync(path.dirname(to), { recursive: true });
	fs.copyFileSync(from, to);
}

// The program ships inside the VSIX. It is downloaded once into `dist/.cache` and checked by size and SHA-512.
function program(pin) {
	const cached = path.join(root, "dist", ".cache", pin.file);
	const good = file => fs.existsSync(file) && fs.statSync(file).size === pin.size && createHash("sha512").update(fs.readFileSync(file)).digest("hex") === pin.sha512;
	if (!good(cached)) {
		// A name of its own for the download: a broken one never counts as the cache.
		const temp = cached + ".tmp";
		fs.mkdirSync(path.dirname(cached), { recursive: true });
		execFileSync("curl", ["--fail", "--silent", "--show-error", "--location", "--output", temp, pin.url], { stdio: "inherit" });
		if (!good(temp)) throw new Error("Checksum mismatch: " + pin.file);
		fs.renameSync(temp, cached);
	}
	return cached;
}

function main() {
	// The revision in the payload must be the commit of the sources: a dirty tree is refused.
	if (git("status", "--porcelain")) throw new Error("Commit the source before building: the worktree is dirty");
	const revision = git("rev-parse", "HEAD");
	const manifest = JSON.parse(fs.readFileSync(path.join(root, "install.manifest.json"), "utf8"));
	const pin = JSON.parse(fs.readFileSync(path.join(root, "vscode", "runtime.json"), "utf8")).agy;
	fs.rmSync(dist, { recursive: true, force: true });
	// Only explicit manifest entries are copied: no directory is copied recursively.
	for (const entry of manifest.vscode.files) copy(path.join(root, entry.from), path.join(dist, entry.to));
	for (const from of ["install.manifest.json", ...[...manifest.files, ...manifest.config].map(entry => entry.from)]) copy(path.join(root, from), path.join(dist, "payload", from));
	fs.writeFileSync(path.join(dist, "payload", ".revision"), revision + "\n");
	copy(program(pin), path.join(dist, "runtime", pin.file));
	console.log("revision " + revision + "\n" + dist + ": " + fs.readdirSync(dist, { recursive: true }).length + " entries");
}

try {
	main();
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}
