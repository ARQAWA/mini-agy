#!/usr/bin/env node
// Puts harness-mini into Antigravity CLI on this machine. Run again after every change in src/: it is safe to repeat.
// What goes where is written in install.manifest.json.
"use strict";

const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");

const fsp = fs.promises;
const BACKUPS = ".agycli-backups";
const zshrc = path.join(os.homedir(), ".zshrc");

const stat = file => fsp.lstat(file).catch(() => null);
const drop = file => fsp.rm(file, { recursive: true, force: true });
const readText = file => fsp.readFile(file, "utf8").catch(() => null);

// `mode` keeps the access rights of a file that is replaced.
async function writeAtomic(target, data, mode) {
	await fsp.mkdir(path.dirname(target), { recursive: true });
	const temp = target + "." + randomUUID() + ".tmp";
	await fsp.writeFile(temp, data, { mode });
	try {
		await fsp.rename(temp, target);
	} catch (error) {
		await drop(temp);
		throw error;
	}
}

function safe(root, relative) {
	if (typeof relative !== "string" || !/^[^\\:\0]+$/.test(relative) || relative.split("/").some(part => !part || part === "." || part === "..")) {
		throw new Error("Unsafe path: " + String(relative));
	}
	return path.join(root, ...relative.split("/"));
}

async function assertNoLinks(root, target) {
	let current = root;
	for (const part of ["", ...path.relative(root, target).split(path.sep)]) {
		current = path.join(current, part);
		const entry = await stat(current);
		if (!entry) return;
		if (entry.isSymbolicLink()) throw new Error("Unsafe path: " + current);
	}
}

function checkManifest(manifest) {
	if (manifest?.version !== 1 || !Array.isArray(manifest.files) || !Array.isArray(manifest.config)) throw new Error("structure");
	return manifest;
}

// A config fragment sets its top-level keys in the user's JSON file; every other key stays.
// `{gemini}` in a fragment is the install directory with forward slashes.
// Returns null when the file already holds the fragment.
async function mergeConfig(target, fragment, agentDir) {
	const home = agentDir.replace(/\\/g, "/");
	const values = JSON.parse(fragment, (_key, value) => (typeof value === "string" ? value.replaceAll("{gemini}", home) : value));
	const raw = ((await readText(target)) ?? "").replace(/^\uFEFF/, "").trim();
	let current = {};
	try {
		if (raw) current = JSON.parse(raw);
	} catch {
		current = null;
	}
	// A broken file of the user is never overwritten.
	if (current === null || typeof current !== "object" || Array.isArray(current)) throw new Error("Invalid JSON: " + target);
	if (Object.entries(values).every(([key, value]) => isDeepStrictEqual(current[key], value))) return null;
	return Buffer.from(JSON.stringify({ ...current, ...values }, null, 2) + "\n");
}

async function rollback(agentDir) {
	const base = path.join(agentDir, BACKUPS);
	const journal = await readText(path.join(base, "journal.json"));
	let failed = null;
	// Backups without a journal were never applied.
	for (const entry of journal === null ? [] : JSON.parse(journal).reverse()) {
		try {
			if (entry.backup === null) {
				if (await stat(entry.path)) await fsp.rm(entry.path);
			} else {
				await fsp.mkdir(path.dirname(entry.path), { recursive: true });
				await fsp.copyFile(path.join(base, entry.backup), entry.path);
			}
		} catch {
			failed ??= entry.path;
		}
	}
	// The journal stays until every file is back.
	if (failed) throw new Error("Cannot restore " + failed);
	await drop(base);
}

async function installHarness({ sourceDir, agentDir, log = () => {} }) {
	log("install: from " + sourceDir + " to " + agentDir);
	await fsp.mkdir(agentDir, { recursive: true });
	await rollback(agentDir);
	let manifest;
	try {
		manifest = checkManifest(JSON.parse(await fsp.readFile(path.join(sourceDir, "install.manifest.json"), "utf8")));
	} catch (error) {
		throw new Error("Invalid install manifest: " + error.message);
	}
	const source = async from => {
		const file = safe(sourceDir, from);
		await assertNoLinks(sourceDir, file);
		if (!(await stat(file))?.isFile()) throw new Error("Invalid install manifest: " + String(from));
		return file;
	};
	const changes = [];
	for (const entry of manifest.files) {
		const data = await fsp.readFile(await source(entry.from));
		const target = safe(agentDir, entry.to);
		await assertNoLinks(agentDir, target);
		if (!(await fsp.readFile(target).catch(() => null))?.equals(data)) changes.push({ target, data });
	}
	// One fragment per target file.
	for (const entry of manifest.config) {
		const fragment = await fsp.readFile(await source(entry.from), "utf8");
		const target = safe(agentDir, entry.to);
		await assertNoLinks(agentDir, target);
		const data = await mergeConfig(target, fragment, agentDir);
		if (data) changes.push({ target, data });
	}
	const removeDirs = new Set();
	for (const relative of manifest.remove ?? []) {
		const target = safe(agentDir, relative);
		await assertNoLinks(agentDir, target);
		removeDirs.add(path.dirname(target));
		if ((await stat(target))?.isFile()) changes.push({ target });
	}
	const env = manifest.env ?? {};
	log("install: " + changes.length + " to change");
	if (changes.length) {
		const base = path.join(agentDir, BACKUPS);
		await fsp.mkdir(base, { recursive: true });
		const journal = [];
		for (const [index, change] of changes.entries()) {
			const old = await stat(change.target);
			// A replaced file keeps its access rights.
			change.mode = old ? old.mode & 0o777 : undefined;
			const backup = old ? String(index) : null;
			if (backup) await fsp.copyFile(change.target, path.join(base, backup));
			journal.push({ path: change.target, backup });
		}
		await writeAtomic(path.join(base, "journal.json"), JSON.stringify(journal));
		try {
			for (const change of changes) {
				log("install: " + (change.data !== undefined ? "write " : "remove ") + change.target);
				if (change.data !== undefined) await writeAtomic(change.target, change.data, change.mode);
				else await fsp.rm(change.target);
			}
			// Removing the journal is the commit, one step: before it everything can be undone.
			await fsp.rm(path.join(base, "journal.json"));
		} catch (error) {
			log("install: rollback");
			await rollback(agentDir);
			throw error;
		}
		log("install: committed");
		// Backups without a journal are dead: what stays here is dropped by the next install.
		await drop(base).catch(() => {});
	}
	for (const dir of removeDirs) await fsp.rmdir(dir).catch(() => {});
	return { env };
}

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
