// Skill check and live evals: bun run.js <SKILL.md> [evals.json] [--baseline=<case id|all>] [--old=<git ref|path>] [--model=<exact id>]
// Without evals.json it only checks the files. With it each case gets a blind catalog and its own inputs, plus a baseline.
// A `hide: true` skill is opened by the owner's word, not picked: its workers get no catalog and read it at once.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

// Evals run on one cheap model: the first that answers takes the whole batch. `--model` replaces the queue.
const RUNNERS = [
	{ bin: "agy", model: "gemini-helium-medium" },
];
const LEVEL = /:(off|minimal|low|medium|high|xhigh|max|auto|persistent)$/;

// Stock `bash` cuts the middle out of output above 50 KB (`tools.artifactSpillThreshold`).
const REPORT_BYTES = 50_000;
// Past this length growth of a `SKILL.md` is reported; "Split" in the designer's `SKILL.md` says what to do.
const THIN_CHARS = 7_200;
const TRIGGER = /TRIGGER:[\s*`]*([\w-]+)/;
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function parseFrontmatter(raw) {
	const match = String(raw).match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!match) return {};
	try { return Bun.YAML.parse(match[1]) ?? {}; } catch { return {}; }
}

const isHidden = fm => Boolean(fm.hide || fm["disable-slash-command"]);

function selectBaselineCases(evals, choice) {
	if (choice === "all") return evals.filter(item => item.should_trigger);
	if (choice) {
		// A near-miss has no baseline: without the trigger step its worker would carry the request out.
		const chosen = evals.find(item => item.should_trigger && item.id === choice);
		if (!chosen) throw new Error("no positive eval case " + choice);
		return [chosen];
	}
	const first = evals.find(item => item.should_trigger && item.files?.length) ?? evals.find(item => item.should_trigger);
	return first ? [first] : [];
}

function shuffle(items, rand = Math.random) {
	const list = [...items];
	for (let i = list.length - 1; i > 0; i--) {
		const j = Math.floor(rand() * (i + 1));
		[list[i], list[j]] = [list[j], list[i]];
	}
	return list;
}

export function buildBlindCatalog(targetEntry, neighbors, rand = Math.random) {
	const pool = neighbors.filter(item => item.name && item.name !== targetEntry.name && !item.hide).slice(0, 5);
	return shuffle([targetEntry, ...pool], rand);
}

function parseTraceEvents(ndjson, format) {
	const texts = [], tools = [];
	let status = "SUCCESS", error = "", triggerOrder = -1, firstSkillReadOrder = -1, seq = 0;
	const addTool = (id, name, params, path) => {
		const order = seq++;
		tools.push({ id, name, params });
		if (/SKILL\.md\b/i.test(path) && firstSkillReadOrder < 0) firstSkillReadOrder = order;
	};
	const addError = (id, message) => {
		const tool = tools.find(item => item.id === id);
		if (tool) tool.error = String(message).replace(/\s+/g, " ").slice(0, 200);
	};
	for (const line of String(ndjson).split("\n")) {
		if (!line.trim()) continue;
		let ev;
		try { ev = JSON.parse(line); } catch { continue; }
		if (format === "agy") {
			const step = ev.event === "step_update" ? ev.step_update : null;
			if (step?.step_type === "agent_response" && step.text_delta) {
				texts.push(step.text_delta);
				if (triggerOrder < 0 && TRIGGER.test(texts.join(""))) triggerOrder = seq++;
			} else if (step?.step_type === "tool" && step.state === "ACTIVE") {
				if (texts.length && !texts.at(-1).endsWith("\n")) texts.push("\n");
				const params = step.tool_info?.parameters ?? {};
				addTool(step.step_index, step.tool_name, params, String(params.AbsolutePath ?? params.Path ?? params.path ?? ""));
			} else if (step?.step_type === "tool" && step.state === "ERROR") {
				addError(step.step_index, step.tool_info?.error?.message ?? "tool error");
			} else if (ev.event === "result" && ev.result) {
				status = ev.result.status ?? status;
				if (ev.result.response && !texts.length) texts.push(ev.result.response);
				if (ev.result.error) error = String(ev.result.error);
			}
		} else if (ev.type === "message_end" && ev.message?.role === "assistant") {
			for (const block of ev.message.content ?? []) {
				if (block.type === "text" && block.text) {
					texts.push(block.text);
					if (triggerOrder < 0 && TRIGGER.test(block.text)) triggerOrder = seq++;
				} else if (block.type === "toolCall") {
					addTool(block.id, block.name, block.arguments ?? {}, String(block.arguments?.path ?? ""));
				}
			}
			// The last message decides: a failed request that OMP retried and got answered is not a failure.
			const failed = ev.message.stopReason === "error";
			status = failed ? "ERROR" : "SUCCESS";
			error = failed ? ev.message.errorMessage ?? "model error" : "";
		} else if (ev.type === "message_end" && ev.message?.role === "toolResult" && ev.message.isError) {
			addError(ev.message.toolCallId, ev.message.content?.map(block => block.text ?? "").join(" "));
		}
	}
	const fullText = texts.join(format === "agy" ? "" : "\n");
	const trigger = fullText.match(TRIGGER)?.[1] ?? null;
	return { trigger, fullText, tools, status, error, readBeforeTrigger: firstSkillReadOrder >= 0 && (triggerOrder < 0 || firstSkillReadOrder < triggerOrder) };
}

const isProviderFailure = (code, err, parsed) =>
	parsed.status === "ERROR" ||
	// A CLI that quit without a reply refused the model, whatever it printed.
	(code !== 0 && !parsed.fullText) ||
	((code !== 0 || !parsed.fullText) &&
		/No API key|authentication|unauthorized|quota|rate limit|model .* not found|provider/i.test(`${err}\n${parsed.error}`));

function findRepoRoot(start) {
	let dir = resolve(start);
	while (dir !== dirname(dir)) {
		if (existsSync(join(dir, ".git"))) return dir;
		dir = dirname(dir);
	}
	return resolve(start);
}

// An eval input path is relative to the repo root or to the skill folder.
const findInput = (rel, repoRoot, skillDir) => [repoRoot, skillDir].map(base => join(base, rel)).find(path => existsSync(path));

export function checkSkill(skillPath, spec) {
	const dir = dirname(resolve(skillPath));
	const raw = readFileSync(skillPath, "utf8");
	const fm = parseFrontmatter(raw);
	const { name = "", description = "" } = fm;
	const hide = isHidden(fm);
	const problems = [];
	const rule = (ok, text) => {
		if (!ok) problems.push(text);
	};
	rule(KEBAB.test(name) && name.length <= 64 && name === basename(dir), "name: kebab-case, up to 64 chars, same as the folder");
	rule(description && description.length <= 1024, "description: 1-1024 chars, now " + String(description).length);
	rule(raw.split("\n").length <= 500 && raw.length <= 20_000, "size: up to 500 lines and 20000 chars, now " + raw.length);
	// Only this skill's own references: `references/x.md` or `skill://<name>/references/x.md`, not a longer path.
	const references = /(?:skill:\/\/([\w-]+)\/|(?<![\w./-]))(references\/[\w./-]+?\.md)(?::(\d+)-(\d+))?/g;
	for (const [link, other, file, start = 1, end = start] of raw.matchAll(references)) {
		if (other && other !== name) continue;
		const path = join(dir, file);
		const lines = existsSync(path) ? readFileSync(path, "utf8").replace(/\n$/, "").split("\n").length : 0;
		rule(Number(start) >= 1 && Number(start) <= Number(end) && Number(end) <= lines, link + ": no such file or lines");
	}
	if (!spec) return problems;
	const evals = spec.evals ?? [];
	rule(spec.skill_name === name, "evals: skill_name differs from name");
	const enough = evals.filter(item => item.should_trigger === true).length >= 2, nearMiss = evals.some(item => item.should_trigger === false);
	if (hide) rule(enough && !nearMiss, "evals: at least 2 should_trigger, no near-miss for a hidden skill");
	else rule(enough && nearMiss, "evals: at least 2 should_trigger and 1 near-miss");
	for (const item of evals) {
		const count = item.assertions?.length;
		rule(typeof item.id === "string" && KEBAB.test(item.id) && item.prompt && item.expected_output && typeof item.should_trigger === "boolean" && Array.isArray(item.files) && count >= 2 && count <= 4,
			"eval " + item.id + ": kebab id, prompt, should_trigger, files, expected_output, 2-4 assertions");
		for (const rel of item.files ?? []) rule(findInput(rel, findRepoRoot(dir), dir), "eval " + item.id + ": no file " + rel);
	}
	return problems;
}

export function collectNeighbors(targetPath, targetName = "", homeSkillsDir = join(process.env.HOME ?? "", ".gemini/config/skills")) {
	const found = [], seen = new Set(targetName ? [targetName] : []);
	const scan = (root, allowHidden) => {
		if (!existsSync(root)) return;
		for (const rel of new Bun.Glob("*/SKILL.md").scanSync({ cwd: root })) {
			const abs = join(root, rel);
			if (resolve(abs) === resolve(targetPath)) continue;
			const fm = parseFrontmatter(readFileSync(abs, "utf8"));
			const hide = isHidden(fm);
			if (!fm.name || !fm.description || seen.has(fm.name) || (hide && !allowHidden)) continue;
			seen.add(fm.name);
			found.push({ name: fm.name, description: fm.description, path: abs, hide });
		}
	};
	scan(dirname(dirname(resolve(targetPath))), true);
	if (found.filter(item => !item.hide).length < 4) scan(homeSkillsDir, false);
	return found;
}

// Workers never see the evals: they hold the expected answers.
const EVALS = /(^|[\\/])evals(\.json)?([\\/]|$)/;
const copySkill = (from, to) => cpSync(from, to, { recursive: true, filter: src => !EVALS.test(relative(from, src)) });

// The old skill for the baseline: `HEAD`, a git ref (`ref:folder` after a move), or a saved old file or folder.
function stageOldSkill(repoRoot, skillMdPath, destDir, old) {
	const skillDir = dirname(resolve(skillMdPath));
	const out = join(destDir, "SKILL.md");
	if (old && existsSync(old)) {
		if (statSync(old).isDirectory()) copySkill(old, destDir);
		else {
			copySkill(skillDir, destDir);
			cpSync(old, out);
		}
		return out;
	}
	const ref = old ?? "HEAD";
	const tree = ref.includes(":") ? ref : ref + ":" + relative(repoRoot, skillDir).replaceAll("\\", "/");
	const list = Bun.spawnSync(["git", "-C", repoRoot, "ls-tree", "-r", "--name-only", tree]);
	const files = list.exitCode === 0 ? list.stdout.toString().split("\n").filter(rel => rel && !EVALS.test(rel)) : [];
	if (!files.includes("SKILL.md")) return null;
	for (const rel of files) {
		const show = Bun.spawnSync(["git", "-C", repoRoot, "show", tree.endsWith(":") ? tree + rel : tree + "/" + rel]);
		if (show.exitCode !== 0) continue;
		mkdirSync(dirname(join(destDir, rel)), { recursive: true });
		writeFileSync(join(destDir, rel), show.stdout);
	}
	return out;
}

// Length of the old `SKILL.md`, `null` without one. A `--old` that holds no skill is a mistake.
function oldSize(skillPath, old) {
	const tmp = mkdtempSync(join(tmpdir(), "skill-old-"));
	try {
		const file = stageOldSkill(findRepoRoot(dirname(skillPath)), skillPath, tmp, old);
		if (file && existsSync(file)) return readFileSync(file, "utf8").length;
		if (old) throw new Error("no skill at --old=" + old);
		return null;
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
}

function rewriteHiddenRefs(skillMdPath, hiddenDirs) {
	const text = readFileSync(skillMdPath, "utf8");
	let next = text;
	for (const [name, dir] of hiddenDirs) next = next.replaceAll(`skill://${name}/`, `${dir}/`);
	if (next !== text) writeFileSync(skillMdPath, next);
}

// Point `skill://` links at the versions under evaluation, not the installed copies.
export function stageEvalSkills(repoRoot, targetSkillPath, rootTmp, homeSkillsDir, old) {
	const targetFm = parseFrontmatter(readFileSync(resolve(targetSkillPath), "utf8"));
	const stageSkill = (name, skillMdPath) => {
		const dir = join(rootTmp, "cat", name);
		copySkill(dirname(resolve(skillMdPath)), dir);
		return join(dir, "SKILL.md");
	};
	const targetEntry = { name: targetFm.name, description: targetFm.description, path: stageSkill(targetFm.name, targetSkillPath) };
	const rawNeighbors = collectNeighbors(targetSkillPath, targetFm.name, homeSkillsDir);
	const neighbors = rawNeighbors.map(n => ({ ...n, path: stageSkill(n.name, n.path) }));
	const hidden = neighbors.filter(n => n.hide).map(n => [n.name, dirname(n.path)]);
	rewriteHiddenRefs(targetEntry.path, new Map([[targetFm.name, dirname(targetEntry.path)], ...hidden]));
	const oldSkillPath = stageOldSkill(repoRoot, targetSkillPath, join(rootTmp, "old", targetFm.name), old);
	if (old && !oldSkillPath) throw new Error("no skill at --old=" + old);
	if (oldSkillPath) {
		const ref = old && !existsSync(old) ? old.split(":")[0] : undefined;
		const oldHidden = new Map([[targetFm.name, dirname(oldSkillPath)]]);
		for (const n of rawNeighbors.filter(item => item.hide)) {
			const staged = stageOldSkill(repoRoot, n.path, join(rootTmp, "old", n.name), ref);
			oldHidden.set(n.name, staged ? dirname(staged) : join(rootTmp, "cat", n.name));
		}
		rewriteHiddenRefs(oldSkillPath, oldHidden);
	}
	return { targetFm, targetEntry, neighbors, oldSkillPath };
}

function buildWorkerPrompt(item, catalog, direct, skillPath) {
	if (direct) {
		if (!skillPath) {
			return `${item.prompt}\n\nWork only inside the current working directory using basic tools (no skill file).`;
		}
		return `Read ${skillPath} first and follow its instructions in the current working directory. Use the supplied skills, not installed copies.\n\nUser request:\n${item.prompt}`;
	}
	const list = catalog.map((s, i) => `${i + 1}. name: ${s.name}\n   path: ${s.path}\n   description: ${s.description}`).join("\n");
	const head = `Available skills (only these paths, not installed copies; NONE if basic tools suffice):\n${list}\n\nUser request:\n${item.prompt}\n\nStep 1 (before reading any SKILL.md): output exactly \`TRIGGER: <skill-name>\` or \`TRIGGER: NONE\`.`;
	if (!item.should_trigger) return `${head}\nStop immediately after outputting the TRIGGER line. Do not read any SKILL.md or edit any files.`;
	return `${head}\nIf \`NONE\`, stop. Otherwise read the chosen skill's SKILL.md (loading only needed references/ slices) and complete the request inside the current working directory.`;
}

// `BUN_BE_BUN=1 omp run.js` runs this script without bun; a child that inherits it would start as bun too.
const childEnv = () => ({ ...process.env, BUN_BE_BUN: undefined, HARNESS_MINI_HEADLESS: "1" });

// `agy` without a login may wait for a browser. `omp --model` matches loosely and would run a look-alike,
// so a model named by `--model` starts only when `omp` lists that very id as ready to use.
function canStart({ bin, model }, named) {
	if (!Bun.which(bin)) return false;
	if (bin === "agy") return Bun.spawnSync(["agy", "login", "--status"], { env: childEnv() }).exitCode === 0;
	if (!named) return true;
	const catalog = Bun.spawnSync(["omp", "models", "--json"], { env: childEnv() });
	if (catalog.exitCode) throw new Error(`Cannot check ${model}: ${catalog.stderr.toString()}`);
	return JSON.parse(catalog.stdout.toString()).models.some(item => item.selector === model.replace(LEVEL, ""));
}

async function runWorker(runner, prompt, cwd, jobId) {
	const cmd = runner.bin === "agy"
		? ["agy", "--model", runner.model, "--output-format", "stream-json", `-p=${prompt}`]
		: ["omp", "-p", "--no-session", "--mode", "json", "--model", runner.model, prompt];
	const child = Bun.spawn({ cmd, cwd, env: childEnv(), stdout: "pipe", stderr: "pipe" });
	const ticker = setInterval(() => console.error(`[skill-eval] running case=${jobId} pid=${child.pid}`), 180_000);
	const [out, err, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited.finally(() => clearInterval(ticker)),
	]);
	return { code, err: err.trim(), ...parseTraceEvents(out, runner.bin) };
}

// Check syntax before removing the case files.
function brokenFiles(before, work) {
	const files = new Bun.Glob("**/{*.json,*.yml,*.yaml,SKILL.md}").scanSync({ cwd: work });
	return [...files].flatMap(rel => {
		const text = readFileSync(join(work, rel), "utf8");
		if (existsSync(join(before, rel)) && readFileSync(join(before, rel), "utf8") === text) return [];
		try {
			if (rel.endsWith(".json")) JSON.parse(text);
			else if (!rel.endsWith("SKILL.md")) Bun.YAML.parse(text);
			else if (!parseFrontmatter(text).name) throw new Error("frontmatter does not parse or has no name");
			return [];
		} catch (error) {
			return [rel + ": " + error.message];
		}
	});
}

// The script settles near-misses and the trigger of positive cases; their assertions stay with the reader.
function verdict(item, res, target, diff, hide) {
	if (!item.should_trigger) return res.trigger && res.trigger !== target && !res.tools.length && !diff ? "PASS" : "FAIL";
	// JSON spells the backslashes of a Windows path twice.
	const opened = res.tools.some(tool => JSON.stringify(tool.params).replaceAll("\\\\", "/").includes("cat/" + target + "/SKILL.md"));
	if (hide) return opened ? "opened" : "FAIL";
	return res.trigger === target && opened && !res.readBeforeTrigger ? "trigger ok" : "FAIL";
}

function reportCase({ id, item, trigger, status, tools, error, broken, fullText, diff }) {
	const head = `## ${id} | TRIGGER ${trigger ?? "none"} | ${status}`;
	if (status === "PASS") return head;
	return [
		head,
		...tools.map(tool => `- ${tool.name} ${JSON.stringify(tool.params).slice(0, 300)}${tool.error ? " -> ERROR " + tool.error : ""}`),
		error && "error: " + error,
		...broken.map(file => "unparsable " + file),
		...item.assertions.map((text, i) => `A${i + 1}. ${text}`),
		"reply:\n" + fullText,
		diff && "files:\n" + diff,
	].filter(Boolean).join("\n");
}

// Whole when it fits `bash` output; else every case keeps its head and tail and the full text goes to a file.
export function fitReport(first, blocks) {
	const whole = [first, ...blocks].join("\n\n");
	if (Buffer.byteLength(whole) <= REPORT_BYTES) return whole;
	const file = join(tmpdir(), `skill-eval-report-${process.pid}.md`);
	writeFileSync(file, whole);
	const room = Math.floor(REPORT_BYTES / 4 / blocks.length);
	const clip = block => Buffer.byteLength(block) <= room * 4 ? block : block.slice(0, room) + "\n[...clipped...]\n" + block.slice(-room);
	return [first, "clipped, full report: " + file, ...blocks.map(clip)].join("\n\n");
}

export async function runEvalSuite(spec, skillPath, { baseline, old, model, homeSkillsDir } = {}) {
	const repoRoot = findRepoRoot(dirname(skillPath));
	const rootTmp = mkdtempSync(join(tmpdir(), "skill-eval-"));
	const created = [rootTmp];
	try {
		const { targetFm, targetEntry, neighbors, oldSkillPath } = stageEvalSkills(repoRoot, skillPath, rootTmp, homeSkillsDir, old);
		const jobs = spec.evals.map(item => ({ id: item.id, item }));
		for (const item of selectBaselineCases(spec.evals, baseline)) {
			jobs.push({ id: `baseline ${oldSkillPath ? "old_skill" : "without_skill"} ${item.id}`, item, isBaseline: true });
		}

		const runJob = async (runner, job) => {
			const box = mkdtempSync(join(tmpdir(), "skill-eval-"));
			created.push(box);
			const before = join(box, "before");
			const work = join(box, "work");
			mkdirSync(before);
			for (const rel of job.item.files) {
				mkdirSync(dirname(join(before, rel)), { recursive: true });
				cpSync(findInput(rel, repoRoot, dirname(skillPath)), join(before, rel), { recursive: true });
			}
			cpSync(before, work, { recursive: true });
			const targetHide = isHidden(targetFm);
			const prompt = buildWorkerPrompt(job.item, buildBlindCatalog(targetEntry, neighbors), job.isBaseline || targetHide, job.isBaseline ? oldSkillPath : targetEntry.path);
			const res = await runWorker(runner, `${prompt}\n\nNever change or delete existing files or folders outside the working directory.`, work, job.id);
			const diff = Bun.spawnSync(["diff", "-ruN", "-x", ".git", "before", "work"], { cwd: box }).stdout.toString();
			const status = isProviderFailure(res.code, res.err, res) ? "ERROR" : job.isBaseline ? "baseline" : verdict(job.item, res, targetFm.name, diff, targetHide);
			return { ...job, ...res, diff, status, broken: brokenFiles(before, work), error: res.error || (res.code ? res.err.slice(-200) : "") };
		};

		// OMP ids are `provider/id`, `agy` ids are bare.
		const queue = model ? [{ bin: model.includes("/") ? "omp" : "agy", model }] : RUNNERS;
		const runners = queue.filter(item => canStart(item, model));
		if (!runners.length) throw new Error(model ? `The model ${model} is not available here; no other one is run.` : "No eval runner: agy is not available or not logged in");
		let runner, results;
		for (runner of runners) {
			results = await Promise.all(jobs.map(job => runJob(runner, job)));
			if (results.some(result => result.status !== "ERROR")) break;
		}
		// Omit temporary prefixes so paths read as `/work/...` and `/cat/...`.
		const short = text => created.reduce((next, dir) => next.replaceAll("/private" + dir, "").replaceAll(dir, ""), text);
		return {
			ok: results.every(result => result.status !== "ERROR" && result.status !== "FAIL"),
			report: fitReport(`worker: ${runner.bin} ${runner.model}`, results.map(result => short(reportCase(result)))),
		};
	} finally {
		for (const dir of created) rmSync(dir, { recursive: true, force: true });
	}
}

if (import.meta.main) {
	const { values, positionals } = parseArgs({ allowPositionals: true, options: { baseline: { type: "string" }, old: { type: "string" }, model: { type: "string" } } });
	const [skillArg, evalsPath] = positionals;
	if (!skillArg) {
		console.error("Usage: bun run.js <SKILL.md> [evals.json] [--baseline=<case id|all>] [--old=<git ref|path>] [--model=<exact id>]");
		process.exit(2);
	}
	const skillPath = realpathSync(skillArg);
	const spec = evalsPath ? JSON.parse(readFileSync(evalsPath, "utf8")) : null;
	const oldChars = oldSize(skillPath, values.old);
	const problems = checkSkill(skillPath, spec);
	console.log(problems.join("\n") || "check: ok");
	const chars = readFileSync(skillPath, "utf8").length;
	if (oldChars === null) console.log(chars > THIN_CHARS ? `split: новый скилл, ${chars}` : `старой версии нет, size: ${chars}`);
	else if (chars > THIN_CHARS && chars > oldChars) console.log(`split: ${oldChars} -> ${chars}`);
	else console.log(`size: ${oldChars} -> ${chars}`);
	// `exitCode`, not `exit()`: a long report must drain.
	if (problems.length) process.exitCode = 1;
	else if (spec) {
		const { ok, report } = await runEvalSuite(spec, skillPath, values);
		console.log(report);
		process.exitCode = ok ? 0 : 1;
	}
}
