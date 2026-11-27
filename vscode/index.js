"use strict";

// ARQAWA AGYCLI: Antigravity CLI (agy) in VS Code tabs on a Windows VDI. The harness is installed and
// updated inside the extension host. The program starts one way only: node-pty -> PowerShell -> Git Bash
// -> program. Read dev/VDI.md before changing the launch.

const { execFile } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isDeepStrictEqual, promisify } = require("node:util");
const { gunzipSync } = require("node:zlib");
const messages = require("./messages.json");
const pins = require("./runtime.json");

const fsp = fs.promises;
const GIT_BASH = "C:\\Program Files\\Git\\bin\\bash.exe";
const REPO = "ARQAWA/mini-agy";
const PROXY_VARS = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "NODE_USE_ENV_PROXY", "NODE_TLS_REJECT_UNAUTHORIZED"];
const SHA = /^[a-f0-9]{40}$/;
const SHA512 = /^[a-f0-9]{128}$/i;
// A program version is also a directory name: it starts with a digit and holds no path separator.
const VERSION = /^\d[\w.-]*$/;
const BACKUPS = ".agycli-backups";

const text = (key, values = {}) => messages[key].replace(/\{(\w+)\}/g, (all, name) => (name in values ? String(values[name]) : all));
const fail = (key, values) => new Error(text(key, values));
const stat = file => fsp.lstat(file).catch(() => null);
const drop = file => fsp.rm(file, { recursive: true, force: true });
const list = dir => fsp.readdir(dir).catch(() => []);
const readText = file => fsp.readFile(file, "utf8").catch(() => null);
// A process that is already gone may refuse the kill.
const kill = proc => {
	try {
		proc?.kill();
	} catch {}
};
const bashQuote = value => "'" + value.replace(/'/g, "'\\''") + "'";
const psQuote = value => "'" + value.replace(/'/g, "''") + "'";
// Git Bash reads a path with forward slashes as it is; doubled backslashes it would fold.
const words = values => values.map(value => bashQuote(value.replace(/\\/g, "/"))).join(" ");
// No double quotes anywhere in the command: PowerShell 5.1 does not hand them on.
const psArgs = (bash, inner) => ["-NoLogo", "-NoProfile", "-Command", "& " + psQuote(bash) + " --login -i -c " + psQuote(inner)];
const envGet = (env, name) => Object.keys(env).filter(key => key.toUpperCase() === name).map(key => env[key]).find(Boolean);

function envSet(env, name, value) {
	for (const key of Object.keys(env)) if (key.toUpperCase() === name) delete env[key];
	env[name] = value;
}

async function sha512File(file) {
	const hash = createHash("sha512");
	for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
	return hash.digest("hex");
}

// Windows antivirus may hold a fresh file for a moment: the rename is repeated for about a second.
async function move(temp, target) {
	for (let attempt = 1; ; attempt++) {
		try {
			return await fsp.rename(temp, target);
		} catch (error) {
			if (attempt === 20 || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) {
				await drop(temp);
				throw error;
			}
			await new Promise(resolve => setTimeout(resolve, 50));
		}
	}
}

// `mode` keeps the access rights of a file that is replaced.
async function writeAtomic(target, data, mode) {
	await fsp.mkdir(path.dirname(target), { recursive: true });
	const temp = target + "." + randomUUID() + ".tmp";
	await fsp.writeFile(temp, data, { mode });
	await move(temp, target);
}

// Network. Node's fetch reads neither `http.proxy` nor the proxy environment, so with a proxy everything
// goes through curl.exe from System32: the one program the extension host starts itself.
// curl takes the proxy from its environment: credentials never reach the command line.
function curl(args, env) {
	const file = process.env.SystemRoot ? path.join(process.env.SystemRoot, "System32", "curl.exe") : "curl";
	return promisify(execFile)(file, args, { env, windowsHide: true, maxBuffer: 1 << 24 }).then(result => result.stdout);
}

function transport({ proxy, insecure }) {
	if (!proxy) {
		return {
			async json(url, headers) {
				const response = await fetch(url, { headers });
				if (!response.ok) throw fail("lookup", { status: response.status });
				return response.json();
			},
			async download(url, file) {
				const response = await fetch(url);
				if (!response.ok || !response.body) throw fail("download", { status: response.status });
				await fsp.writeFile(file, response.body);
			},
		};
	}
	const env = { ...process.env };
	for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"]) envSet(env, name, proxy);
	const base = ["--fail", "--silent", "--show-error", "--location", ...(insecure ? ["--insecure"] : [])];
	return {
		json: async (url, headers = {}) => JSON.parse(await curl([...base, ...Object.entries(headers).flatMap(([name, value]) => ["--header", name + ": " + value]), url], env)),
		download: (url, file) => curl([...base, "--retry", "3", "--output", file, url], env),
	};
}

function isAlive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error.code !== "ESRCH";
	}
}

// The extension storage keeps a short list of its own; everything else is deleted. A file that
// Windows still holds is left for the next window.
async function sweep(storageDir, version) {
	const live = name => isAlive(Number(/\d+/.exec(name)[0]));
	const keep = name => name === "payload" || (/^shell-\d+\.sh$/.test(name) && live(name));
	const clean = async (dir, own) => {
		for (const name of await list(dir)) if (!own(name)) await drop(path.join(dir, name)).catch(() => {});
	};
	await clean(storageDir, keep);
	await clean(path.join(storageDir, "payload"), name => name === version);
}

// Harness installation: the explicit manifest, a journaled replacement.

function safe(root, relative) {
	if (typeof relative !== "string" || !/^[^\\:\0]+$/.test(relative) || relative.split("/").some(part => !part || part === "." || part === "..")) {
		throw fail("path", { value: String(relative) });
	}
	return path.join(root, ...relative.split("/"));
}

async function assertNoLinks(root, target) {
	let current = root;
	for (const part of ["", ...path.relative(root, target).split(path.sep)]) {
		current = path.join(current, part);
		const entry = await stat(current);
		if (!entry) return;
		if (entry.isSymbolicLink()) throw fail("path", { value: current });
	}
}

function checkManifest(manifest) {
	if (manifest?.version !== 1 || !Array.isArray(manifest.files) || !Array.isArray(manifest.config)) throw new Error("structure");
	return manifest;
}

// A config fragment sets its top-level keys in the user's JSON file; every other key stays.
// `{gemini}` in a fragment is the install directory with forward slashes: cmd.exe and sh both read such a path.
// Returns null when the file already holds the fragment.
async function mergeConfig(target, fragment, agentDir) {
	const home = agentDir.replace(/\\/g, "/");
	const values = JSON.parse(fragment, (key, value) => (typeof value === "string" ? value.replaceAll("{gemini}", home) : value));
	const raw = ((await readText(target)) ?? "").replace(/^\uFEFF/, "").trim();
	let current = {};
	try {
		if (raw) current = JSON.parse(raw);
	} catch {
		current = null;
	}
	// A broken file of the user is never overwritten.
	if (current === null || typeof current !== "object" || Array.isArray(current)) throw fail("config", { path: target });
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
	if (failed) throw fail("backup", { path: failed });
	await drop(base);
}

// Installs one payload into `agentDir` (`~/.gemini`). `pointer` is one more file of the same transaction:
// the revision pointer of Update. `log` names every step for the output channel.
// Returns the environment the manifest asks for.
async function installHarness({ sourceDir, agentDir, pointer, log = () => {} }) {
	log("install: from " + sourceDir + " to " + agentDir);
	await fsp.mkdir(agentDir, { recursive: true });
	await rollback(agentDir);
	let manifest;
	try {
		manifest = checkManifest(JSON.parse(await fsp.readFile(path.join(sourceDir, "install.manifest.json"), "utf8")));
	} catch (error) {
		throw fail("manifest", { reason: error.message });
	}
	const source = async from => {
		const file = safe(sourceDir, from);
		await assertNoLinks(sourceDir, file);
		if (!(await stat(file))?.isFile()) throw fail("manifest", { reason: String(from) });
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
	for (const relative of manifest.remove ?? []) {
		const target = safe(agentDir, relative);
		await assertNoLinks(agentDir, target);
		if ((await stat(target))?.isFile()) changes.push({ target });
	}
	if (pointer && (await readText(pointer.target)) !== pointer.data) changes.push(pointer);
	const result = { changed: changes.length > 0, env: manifest.env ?? {} };
	log("install: " + changes.length + " to change");
	if (!changes.length) return result;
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
	return result;
}

// The harness in use: the revision Update left a pointer to, else the copy inside the extension.
async function selectPayload({ extensionPath, storageDir, version }) {
	const base = path.join(storageDir, "payload", version);
	const pointer = path.join(base, "current.json");
	const raw = await readText(pointer);
	if (raw === null) return { base, pointer, revision: null, dir: path.join(extensionPath, "payload") };
	let revision;
	try {
		revision = JSON.parse(raw);
	} catch {}
	if (!SHA.test(revision)) throw fail("pointer", { path: pointer });
	return { base, pointer, revision, dir: path.join(base, revision) };
}

// Update: the head of main, unpacked here in the extension host; no program is started for it.

// A tar stream as GitHub writes it: ustar headers, pax records for long paths.
function readTar(bytes) {
	const files = new Map();
	let long = null;
	for (let offset = 0; offset + 512 <= bytes.length; ) {
		const header = bytes.subarray(offset, offset + 512);
		if (header.every(byte => byte === 0)) break;
		const field = (start, length) => header.subarray(start, start + length).toString("utf8").replace(/\0.*$/s, "");
		const size = parseInt(field(124, 12).trim() || "0", 8);
		const data = bytes.subarray(offset + 512, offset + 512 + size);
		let sum = 0;
		for (let index = 0; index < 512; index++) sum += index >= 148 && index < 156 ? 32 : header[index];
		if (sum !== parseInt(field(148, 8).trim(), 8) || data.length !== size) throw new Error("damaged archive");
		const type = field(156, 1) || "0";
		if (type === "x") long = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString("utf8"))?.[1] ?? null;
		else if (type === "L") long = data.toString("utf8").replace(/\0.*$/s, "");
		else {
			const prefix = field(345, 155);
			if (type === "0") files.set(long ?? (prefix ? prefix + "/" : "") + field(0, 100), data);
			if (type !== "g") long = null;
		}
		offset += 512 + Math.ceil(size / 512) * 512;
	}
	return files;
}

// VS Code adds its own `__metadata` block to the installed package.json: that is not a change.
function sameFile(name, next, current) {
	if (name !== "package.json") return next.equals(current);
	const plain = data => JSON.stringify({ ...JSON.parse(data), __metadata: undefined });
	try {
		return plain(next) === plain(current);
	} catch {
		return false;
	}
}

// Writes the files the manifest names into `stage`. Returns true when the extension code in the archive
// differs from the installed one. A new pin of the bundled program needs a new VSIX: the update is refused.
async function unpack({ archive, stage, extensionPath }) {
	const bad = reason => fail("extract", { reason });
	let files, root, manifest;
	try {
		files = readTar(gunzipSync(await fsp.readFile(archive), { maxOutputLength: 1 << 26 }));
		root = [...files.keys()][0].split("/")[0] + "/";
		manifest = checkManifest(JSON.parse(files.get(root + "install.manifest.json")));
	} catch (error) {
		throw bad(error.message);
	}
	const data = from => {
		if (!files.has(root + from)) throw bad("missing " + from);
		return files.get(root + from);
	};
	let stale = false;
	for (const entry of manifest.vscode?.files ?? []) {
		const current = await fsp.readFile(safe(extensionPath, entry.to)).catch(() => null);
		if (current && sameFile(entry.to, data(entry.from), current)) continue;
		if (entry.to === "runtime.json") throw fail("rewritten", { marketplace: messages.marketplace });
		stale = true;
	}
	await drop(stage);
	for (const from of ["install.manifest.json", ...[...manifest.files, ...manifest.config].map(entry => entry.from)]) {
		const target = safe(stage, from);
		await fsp.mkdir(path.dirname(target), { recursive: true });
		await fsp.writeFile(target, data(from));
	}
	return stale;
}

async function updateHarness({ extensionPath, storageDir, version, agentDir, web, log }) {
	const { sha } = await web.json(`https://api.github.com/repos/${REPO}/commits/main`, { accept: "application/vnd.github+json", "user-agent": "arqawa-agycli" });
	if (!SHA.test(sha)) throw fail("revision");
	log("update: head " + sha);
	// An interrupted install is undone first: its journal may hold the pointer.
	await rollback(agentDir);
	// A broken pointer stops here: nothing is written.
	const current = await selectPayload({ extensionPath, storageDir, version });
	const builtIn = ((await readText(path.join(extensionPath, "payload", ".revision"))) ?? "").trim();
	const result = { changed: false, stale: false };
	if (current.revision === sha || (current.revision === null && builtIn === sha)) {
		// The revision is already here: it is installed again, so a lost harness file comes back.
		result.changed = (await installHarness({ sourceDir: current.dir, agentDir, log })).changed;
	} else {
		const stage = path.join(current.base, sha);
		// A name of its own per attempt: a broken download never blocks the next one.
		const archive = path.join(storageDir, "mini-agy-" + sha + "." + randomUUID() + ".tar.gz");
		try {
			await fsp.mkdir(storageDir, { recursive: true });
			log("update: download");
			await web.download(`https://codeload.github.com/${REPO}/tar.gz/${sha}`, archive);
			log("update: unpack");
			result.stale = await unpack({ archive, stage, extensionPath });
			await installHarness({ sourceDir: stage, agentDir, pointer: { target: current.pointer, data: JSON.stringify(sha) }, log });
			result.changed = true;
		} catch (error) {
			await drop(stage);
			throw error;
		} finally {
			await drop(archive);
		}
	}
	for (const name of await list(current.base)) if (name !== "current.json" && name !== sha) await drop(path.join(current.base, name));
	return result;
}

// The program. The VSIX carries agy.exe; `Update AGY` puts a newer one next to it, in a directory named
// by its version, and leaves a pointer. Both live in the extension folder: the VDI is known to start
// programs from there.

// The program in use: the version `Update AGY` left a pointer to, else the one inside the VSIX.
// A damaged program is an error: it opens no tab.
function selectProgram(runtimeDir, pin) {
	const pointer = path.join(runtimeDir, "current.json");
	let program = { version: pin.version, size: pin.size, file: path.join(runtimeDir, pin.file) };
	if (fs.existsSync(pointer)) {
		let current;
		try {
			current = JSON.parse(fs.readFileSync(pointer, "utf8"));
		} catch {}
		if (typeof current?.version !== "string" || !VERSION.test(current.version) || !Number.isInteger(current.size)) throw fail("programPointer", { path: pointer });
		program = { version: current.version, size: current.size, file: path.join(runtimeDir, current.version, pin.file) };
	}
	if (fs.statSync(program.file, { throwIfNoEntry: false })?.size !== program.size) throw fail("bundle", { file: program.file });
	return program;
}

// Update AGY: the latest release of the vendor, downloaded here in the extension host and checked by SHA-512.
// No program is started for it. `latest` is the release manifest the vendor's own installer reads.
async function updateProgram({ runtimeDir, pin, latest, web, log }) {
	const next = await web.json(latest);
	if (typeof next?.version !== "string" || !VERSION.test(next.version) || !/^https:\/\//.test(next.url) || !SHA512.test(next.sha512)) throw fail("latest");
	log("update agy: latest " + next.version);
	let current = null;
	// A broken pointer or a damaged program counts as none: this command repairs both.
	try {
		current = selectProgram(runtimeDir, pin);
	} catch {}
	if (current?.version === next.version) return { version: next.version, changed: false };
	const dir = path.join(runtimeDir, next.version);
	const file = path.join(dir, pin.file);
	// A name of its own per attempt: a broken download never blocks the next one.
	const temp = file + "." + randomUUID() + ".tmp";
	try {
		await fsp.mkdir(dir, { recursive: true });
		log("update agy: download " + next.url);
		await web.download(next.url, temp);
		if ((await sha512File(temp)) !== next.sha512.toLowerCase()) throw fail("checksum", { file: pin.file });
		const { size } = await fsp.stat(temp);
		await move(temp, file);
		// The pointer is the only activation step: a failure before it changes nothing.
		await writeAtomic(path.join(runtimeDir, "current.json"), JSON.stringify({ version: next.version, size }));
	} catch (error) {
		await drop(dir).catch(() => {});
		throw error;
	} finally {
		await drop(temp).catch(() => {});
	}
	// Older downloads go; a file Windows still holds is left for the next update.
	for (const name of await list(runtimeDir)) if (![pin.file, "current.json", next.version].includes(name)) await drop(path.join(runtimeDir, name)).catch(() => {});
	return { version: next.version, changed: true };
}

// Tab environment and command.

// The `http.proxy` setting wins; an empty one falls back to the proxy VS Code was started with.
const pickProxy = (setting, env) => setting || envGet(env, "HTTPS_PROXY") || envGet(env, "HTTP_PROXY") || envGet(env, "ALL_PROXY") || "";

function tabEnv({ base, setting, insecure, programDir, harness }) {
	const env = { ...base };
	const proxy = pickProxy(setting, env);
	if (proxy) for (const name of ["HTTP_PROXY", "HTTPS_PROXY"]) envSet(env, name, proxy);
	if (insecure) envSet(env, "NODE_TLS_REJECT_UNAUTHORIZED", "0");
	// The profile of Git Bash may wipe these: the tab command puts them back from the AGYCLI_ copies.
	for (const name of PROXY_VARS) if (envGet(env, name)) envSet(env, "AGYCLI_" + name, envGet(env, name));
	envSet(env, "PATH", [programDir, envGet(env, "PATH")].filter(Boolean).join(";"));
	// The program is replaced only by `Update AGY`: its own background updater stays off.
	envSet(env, "AGY_CLI_DISABLE_AUTO_UPDATE", "true");
	for (const [name, value] of Object.entries(harness)) envSet(env, name, String(value));
	return env;
}

// The managed environment, restored after the user profile. Values arrive as AGYCLI_ variables,
// never in the command line: a proxy password stays out of it.
const restoreEnv = programDir => [
	"unset http_proxy https_proxy all_proxy no_proxy",
	...PROXY_VARS.map(name => "[[ -n $AGYCLI_" + name + " ]] && export " + name + "=$AGYCLI_" + name),
	"export PATH=$(cygpath -u " + words([programDir]) + "):$PATH",
];

function loadPty(appRoot) {
	const candidates = ["node_modules.asar", "node_modules"].map(dir => path.join(appRoot, dir, "node-pty"));
	for (const candidate of candidates) {
		try {
			return require(candidate);
		} catch {}
	}
	throw fail("nodePty", { path: candidates[0] });
}

function createCli(host) {
	const { vscode, storageDir, extensionPath } = host;
	const runtimeDir = path.join(extensionPath, "runtime");
	const terminals = new Set();
	const processes = new Set();
	const counts = { chat: 0, shell: 0 };
	let swept = null;
	let queue = Promise.resolve();
	// A popup leaves no trace: every step and every error also goes to the `AGY CLI` output channel.
	const channel = vscode.window.createOutputChannel("AGY CLI");
	const log = line => channel.appendLine(new Date().toISOString() + " " + line);
	const trace = error => log(error.stack ?? String(error));

	// One window installs and updates in turn; the cleanup runs once, before the first of them.
	function queued(action) {
		const next = queue.then(() => (swept ??= sweep(storageDir, host.version))).then(action);
		queue = next.catch(() => {});
		return next;
	}

	// Checks before a command. Nothing is installed here: the reason is only named.
	function ready() {
		if (host.platform !== "win32" || host.arch !== "x64") throw fail("platform");
		if (!fs.existsSync(GIT_BASH)) throw fail("gitBash", { path: GIT_BASH });
		const http = vscode.workspace.getConfiguration("http");
		const setting = (http.get("proxy") ?? "").trim();
		const insecure = http.get("proxyStrictSSL") === false;
		return {
			setting,
			insecure,
			pty: loadPty(vscode.env.appRoot),
			agentDir: path.join(host.homedir, ".gemini"),
			web: transport({ proxy: pickProxy(setting, host.env), insecure }),
		};
	}

	async function prepare(env) {
		// An interrupted install is undone first: its journal may hold the pointer.
		await rollback(env.agentDir);
		const payload = await selectPayload(host);
		return installHarness({ sourceDir: payload.dir, agentDir: env.agentDir, log }).catch(error => {
			trace(error);
			throw fail("installFailed", { reason: error.message });
		});
	}

	function openTab(kind) {
		const env = ready();
		// A damaged program opens no tab.
		selectProgram(runtimeDir, pins.agy);
		const emitter = new vscode.EventEmitter();
		let proc = null;
		let closed = false;
		async function start(size) {
			const harness = await queued(() => prepare(env));
			// A tab closed while it was loading leaves nothing behind.
			if (closed) return;
			// Selected after the queue: an `Update AGY` that ran meanwhile has moved the pointer.
			const program = selectProgram(runtimeDir, pins.agy);
			const programDir = path.dirname(program.file);
			const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? host.homedir;
			let inner = [...restoreEnv(programDir), words([program.file])].join("; ");
			if (kind === "shell") {
				// The terminal tab is Git Bash left open: its rc file restores the same environment.
				const rc = path.join(storageDir, "shell-" + process.pid + ".sh");
				await writeAtomic(rc, ["[ -f ~/.bashrc ] && . ~/.bashrc", ...restoreEnv(programDir)].join("\n") + "\n");
				inner = "exec bash --rcfile " + words([rc]) + " -i";
			}
			proc = env.pty.spawn("powershell.exe", psArgs(GIT_BASH, inner), {
				name: "xterm-256color",
				cols: size?.columns ?? 120,
				rows: size?.rows ?? 30,
				cwd,
				env: tabEnv({ base: host.env, setting: env.setting, insecure: env.insecure, programDir, harness: harness.env }),
			});
			const child = proc;
			processes.add(child);
			child.onData(data => emitter.fire(data));
			log(kind + " tab started: " + program.file);
			child.onExit(event => {
				processes.delete(child);
				log(kind + " tab exit " + event?.exitCode);
			});
			if (closed) kill(child);
		}
		const terminal = vscode.window.createTerminal({
			name: (kind === "chat" ? "AGY " : "AGY terminal ") + ++counts[kind],
			location: { viewColumn: vscode.ViewColumn.Active },
			pty: {
				onDidWrite: emitter.event,
				open: size =>
					start(size).catch(error => {
						trace(error);
						emitter.fire(error.message + "\r\n");
						void vscode.window.showErrorMessage(error.message);
					}),
				handleInput: data => proc?.write(data),
				setDimensions: size => proc?.resize(size.columns, size.rows),
				close() {
					closed = true;
					kill(proc);
				},
			},
		});
		terminals.add(terminal);
		terminal.show();
		return terminal;
	}

	async function update() {
		const env = ready();
		if (terminals.size) throw fail("closeTabs");
		const result = await queued(() => updateHarness({ extensionPath, storageDir, version: host.version, agentDir: env.agentDir, web: env.web, log }));
		log("update: changed " + result.changed + ", stale " + result.stale);
		void vscode.window.showInformationMessage(messages.updated);
		if (result.stale) void vscode.window.showInformationMessage(messages.stale);
		return result;
	}

	async function updateAgy() {
		const env = ready();
		if (terminals.size) throw fail("closeTabs");
		const result = await queued(() => updateProgram({ runtimeDir, pin: pins.agy, latest: pins.latest, web: env.web, log }));
		log("update agy: " + result.version + ", changed " + result.changed);
		void vscode.window.showInformationMessage(text(result.changed ? "programUpdated" : "programLatest", result));
		return result;
	}

	const guarded = (action, wrap = message => message) => async () => {
		try {
			return await action();
		} catch (error) {
			trace(error);
			void vscode.window.showErrorMessage(wrap(error.message));
		}
	};
	const progress = (title, action) => () => vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, action);

	return {
		// Activation only registers the commands: nothing is downloaded, started or cleaned here.
		activate: () => [
			channel,
			vscode.window.onDidChangeActiveTerminal(active => vscode.commands.executeCommand("setContext", "agycli.terminalActive", terminals.has(active))),
			vscode.window.onDidCloseTerminal(terminal => terminals.delete(terminal)),
			vscode.commands.registerCommand("agycli.newTab", guarded(() => openTab("chat"))),
			vscode.commands.registerCommand("agycli.shellTab", guarded(() => openTab("shell"))),
			vscode.commands.registerCommand("agycli.update", guarded(progress(messages.update, update), reason => text("updateFailed", { reason }))),
			vscode.commands.registerCommand("agycli.updateAgy", guarded(progress(messages.programUpdate, updateAgy), reason => text("programUpdateFailed", { reason }))),
		],
		dispose() {
			for (const child of processes) kill(child);
		},
	};
}

let active = null;

function activate(context) {
	active = createCli({
		vscode: require("vscode"),
		extensionPath: context.extensionPath,
		storageDir: context.globalStorageUri.fsPath,
		version: context.extension.packageJSON.version,
		env: process.env,
		homedir: os.homedir(),
		platform: process.platform,
		arch: process.arch,
	});
	context.subscriptions.push(...active.activate());
}

function deactivate() {
	active?.dispose();
	active = null;
}

module.exports = { activate, deactivate, createCli, installHarness, updateProgram, selectProgram, transport };
