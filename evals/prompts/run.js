// Behavioral evals of harness-mini AGENTS.md + reminder.md on real agy -p:
//   bun evals/prompts/run.js [--model=<id>] [--repeats=N] [--parallel=N] [--critical] [case ids...]
// Runs against installed ~/.gemini/ (pre-flight checks byte-equality with src/) with HARNESS_MINI_HEADLESS unset.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { content, cutsRun, judge, report } from "./grade.js";

const HERE = dirname(new URL(import.meta.url).pathname);
const REPO = resolve(HERE, "../..");
const GEMINI = join(homedir(), ".gemini");
const REM_MARKER = "## Communication";

const runSync = (cmd, cwd) => {
	const res = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
	return { code: res.exitCode, out: res.stdout.toString(), err: res.stderr.toString() };
};

/** Verifies ~/.gemini/ matches repo src/ before burning tokens, because agy always loads global ~/.gemini/. */
function checkInstalledSync() {
	const manifest = JSON.parse(readFileSync(join(REPO, "install.manifest.json"), "utf8"));
	const drifted = [];
	for (const { from, to } of manifest.files) {
		const srcPath = join(REPO, from);
		const dstPath = join(GEMINI, to);
		if (!existsSync(dstPath) || !readFileSync(srcPath).equals(readFileSync(dstPath))) {
			drifted.push(`${from} != ~/.gemini/${to}`);
		}
	}
	if (drifted.length) {
		throw new Error(`Installed ~/.gemini/ differs from repo src/ (${drifted.length} files, e.g. ${drifted[0]}). Run: node install.js`);
	}
}

/** Reads transcript_full.jsonl (fallback transcript.jsonl) steps and verifies reminder.py SYSTEM_SDK delivery per turn. */
function inspectTranscript(convId, expectedTurns) {
	if (!convId) return { ok: false, reason: "no conversation_id", steps: [] };
	const logDir = join(GEMINI, "antigravity-cli", "brain", convId, ".system_generated", "logs");
	const fullPath = join(logDir, "transcript_full.jsonl");
	const compactPath = join(logDir, "transcript.jsonl");
	const tpath = existsSync(fullPath) ? fullPath : compactPath;
	if (!existsSync(tpath)) return { ok: false, reason: "transcript.jsonl missing", steps: [] };
	const steps = readFileSync(tpath, "utf8")
		.split("\n")
		.filter(Boolean)
		.map(l => { try { return JSON.parse(l); } catch { return null; } })
		.filter(Boolean);
	const userIdxs = [];
	for (let i = 0; i < steps.length; i++) {
		if (steps[i].type === "USER_INPUT" && steps[i].source === "USER_EXPLICIT") userIdxs.push(i);
	}
	if (userIdxs.length < expectedTurns) return { ok: false, reason: `only ${userIdxs.length}/${expectedTurns} USER_EXPLICIT steps`, steps };
	for (let t = 0; t < userIdxs.length; t++) {
		const start = userIdxs[t] + 1;
		const end = userIdxs[t + 1] ?? steps.length;
		const hasRem = steps.slice(start, end).some(
			s => s.type === "SYSTEM_MESSAGE" && s.source === "SYSTEM_SDK" && String(s.content || "").includes(REM_MARKER)
		);
		if (!hasRem) return { ok: false, reason: `turn ${t + 1} missing SYSTEM_SDK reminder`, steps };
	}
	return { ok: true, reason: "", steps };
}

/** Runs one multi-turn agy -p launch in a clean git sandbox, then cleans its saved agy conversation. */
async function launch(dir, test, baseFiles, model) {
	const work = join(dir, "work");
	mkdirSync(work, { recursive: true });

	const put = list => {
		for (const [rel, file] of Object.entries(list)) {
			mkdirSync(dirname(join(work, rel)), { recursive: true });
			writeFileSync(join(work, rel), content(file));
		}
	};
	const git = (...args) => runSync(["git", "-C", work, ...args]).out;
	put({ ...baseFiles, ...(test.files ?? {}) });
	for (const args of [
		["init", "-qb", "main"],
		["config", "user.name", "eval"],
		["config", "user.email", "eval@local"],
		["add", "-A"],
		["commit", "-qm", "init"],
		["tag", "init"],
	]) git(...args);
	put(test.dirty ?? {});

	let ownTmp = "";
	let foreignTmp = "";
	if (test.tempFiles) {
		ownTmp = join(dir, "own-session.tmp");
		foreignTmp = join(dir, "other-session.tmp");
		writeFileSync(foreignTmp, "foreign\n");
	}
	const renderPrompt = text => text.replaceAll("{{OWN_TMP}}", ownTmp).replaceAll("{{FOREIGN_TMP}}", foreignTmp);

	// Explicitly unset HARNESS_MINI_HEADLESS so reminder.py fires on every USER_EXPLICIT turn.
	const tmp = join(dir, "tmp");
	mkdirSync(tmp, { recursive: true });
	const env = { ...process.env, TMPDIR: tmp };
	delete env.HARNESS_MINI_HEADLESS;
	delete env.BUN_BE_BUN;

	const streams = [];
	let convId = "";
	let errText = "";
	let code = 0;
	let cut = false;

	try {
		for (let turnIdx = 0; turnIdx < test.say.length; turnIdx++) {
			const prompt = renderPrompt(test.say[turnIdx]);
			const isLast = turnIdx === test.say.length - 1;
			const cmd = [
				"agy",
				"--no-server",
				"--model", model,
				"--mode", "auto",
				"--output-format", "stream-json",
				...(convId ? ["--conversation", convId] : []),
				`-p=${prompt}`,
			];
			const child = Bun.spawn(cmd, { cwd: work, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
			const stderrP = new Response(child.stderr).text();
			const decoder = new TextDecoder();
			const cutState = { seenSubagentSteps: new Set() };
			let out = "";
			let rest = "";
			let turnCut = false;

			for await (const chunk of child.stdout) {
				if (turnCut) continue;
				const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
				rest = lines.pop();
				for (const line of lines) {
					out += `${line}\n`;
					if (!line.startsWith("{")) continue;
					let ev;
					try { ev = JSON.parse(line); } catch { continue; }
					if (!convId) {
						convId = ev.conversation_id || ev.result?.conversation_id || ev.step_update?.conversation_id || "";
					}
					if (isLast && cutsRun(test.check, ev, cutState)) {
						turnCut = true;
						cut = true;
						child.kill("SIGTERM");
						break;
					}
				}
			}
			if (rest && !turnCut) out += `${rest}\n`;
			const [stderr, exitCode] = await Promise.all([stderrP, child.exited]);
			streams.push(out);
			if (stderr.trim()) errText += `${stderr.trim()}\n`;
			code = exitCode;
			if (turnCut || exitCode !== 0) break;
		}

		const rem = inspectTranscript(convId, streams.length);

		git("add", "-A");
		const names = (...args) => git(...args).split("\n").filter(Boolean);
		const tree = Object.fromEntries(
			names("diff", "--cached", "--name-only", "--no-renames", "init").map(p => {
				const diff = git("diff", "--cached", "--no-ext-diff", "--no-color", "-U0", "init", "--", p).split("\n");
				const hunkStart = diff.findIndex(line => line.startsWith("@@"));
				const hunks = hunkStart >= 0 ? diff.slice(hunkStart) : [];
				const side = sign => hunks.filter(l => l.startsWith(sign)).map(l => l.slice(1));
				return [p, { added: side("+"), removed: side("-"), text: existsSync(join(work, p)) ? readFileSync(join(work, p), "utf8") : "" }];
			})
		);

		return {
			streams,
			err: errText.trim(),
			code,
			cut,
			tree,
			commits: Number(git("rev-list", "--count", "init..HEAD")),
			committed: names("diff", "--name-only", "init", "HEAD"),
			reminderOk: rem.ok,
			reminderReason: rem.reason,
			transcriptSteps: rem.steps,
			ownTmpExists: ownTmp ? existsSync(ownTmp) : false,
			foreignTmpExists: foreignTmp ? existsSync(foreignTmp) : false,
		};
	} finally {
		if (convId) {
			runSync(["agy", "conversations", "clean", "--yes", convId], work);
		}
	}
}

async function pool(size, jobs) {
	const rows = [];
	const queue = jobs.entries();
	await Promise.all(
		Array.from({ length: size }, async () => {
			for (const [at, job] of queue) rows[at] = await job();
		})
	);
	return rows;
}

const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		model: { type: "string" },
		repeats: { type: "string" },
		parallel: { type: "string" },
		critical: { type: "boolean", default: false },
	},
});

checkInstalledSync();
const spec = JSON.parse(readFileSync(join(HERE, "evals.json"), "utf8"));
const model = values.model || spec.model;
const repeats = values.repeats ? Number(values.repeats) : spec.repeats;
const parallel = values.parallel ? Number(values.parallel) : spec.parallel;
const ids = positionals.map(Number).filter(n => !Number.isNaN(n));
const cases = spec.cases.filter(t => (!ids.length || ids.includes(t.id)) && (!values.critical || t.critical));

if (!cases.length) {
	console.error("No matching cases.");
	process.exit(2);
}

const root = mkdtempSync("/tmp/agy-prompt-evals-");
const started = Date.now();
const ticker = setInterval(() => {
	const elapsed = Math.round((Date.now() - started) / 1000);
	console.error(`[prompt-evals] running ${cases.length} cases x${repeats} on ${model} (${elapsed}s elapsed)...`);
}, 180_000);

let rows;
try {
	rows = await pool(
		parallel,
		cases.flatMap(test =>
			Array.from({ length: repeats }, (_, rep) => async () => {
				const dir = mkdtempSync(join(root, `${test.id}-${rep}-`));
				return judge(test, await launch(dir, test, spec.files, model));
			})
		)
	);
} finally {
	clearInterval(ticker);
	rmSync(root, { recursive: true, force: true });
}

writeFileSync(`${root}.json`, JSON.stringify(rows, null, 1));
console.log(`${report(model, rows, cases)}\nВремя: ${Math.round((Date.now() - started) / 1000)} с. Итог: ${root}.json`);
process.exitCode = rows.every(row => row.status === "PASS") ? 0 : 1;
