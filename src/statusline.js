// agy status line, two lines. Top: model and effort, folder; right: subagents, cache hit, context.
// Bottom: git branch; right: session id, google quota.
const fs = require("fs");
const os = require("os");
const { execFileSync } = require("child_process");

const dim = text => `\x1b[2m${text}\x1b[22m`;
const width = text => text.replace(/\x1b\[[0-9;]*m/g, "").length;
const percent = value => `${Math.ceil(value)}%`;

const EFFORT = { low: "lw", medium: "md", high: "hi", xhigh: "xh", max: "mx" };
const MODEL_WORD = { sonnet: "sonn", haiku: "haik", hydrogen: "hydr", flash: "flsh" };
const COMPACT = 400000;

function shortModel(model) {
	if (!model) return "";
	let name = String(model.display_name || model.id || "")
		.replace(/\s*\([^)]*\)$/, "")
		.toLowerCase()
		.replace(/^(gemini|claude|openai|anthropic|google)\s+/, "")
		.trim();
	// Move leading version after the model word: "4 hydrogen" -> "hydrogen 4".
	name = name.replace(/^(\d+(?:\.\d+)?)\s+([a-z]+)(.*)$/, "$2 $1$3");
	name = name.replace(/^[a-z]+/, word => MODEL_WORD[word] || (word.length > 4 ? word.slice(0, 4) : word));
	const effort = model.effort ? (EFFORT[String(model.effort).toLowerCase()] || String(model.effort).toLowerCase()) : "";
	return effort ? `${name} ${effort}` : name;
}

function shortDir(dir, max = 26) {
	const home = os.homedir();
	const text = dir.startsWith(home) ? "~" + dir.slice(home.length) : dir;
	return text.length > max ? "..." + text.slice(-(max - 3)) : text;
}

function branch(dir) {
	try {
		const out = execFileSync("git", ["-C", dir, "status", "--porcelain=v2", "--branch"], {
			encoding: "utf8", timeout: 1000, stdio: ["ignore", "pipe", "ignore"],
		});
		let head = "", ahead = 0, behind = 0, dirty = 0;
		for (const row of out.split(/\r?\n/)) {
			if (!row) continue;
			if (row.startsWith("# branch.head ")) head = row.slice(14);
			else if (row.startsWith("# branch.ab ")) {
				const m = row.match(/\+(\d+)\s+-(\d+)/);
				if (m) { ahead = Number(m[1]); behind = Number(m[2]); }
			} else if (!row.startsWith("#")) dirty++;
		}
		if (!head || head === "(detached)") return "";
		const parts = [head];
		if (ahead) parts.push(`+${ahead}`);
		if (behind) parts.push(`-${behind}`);
		if (dirty) parts.push(`*${dirty}`);
		return parts.join(" ");
	} catch {
		return "";
	}
}

function line(left, right, total) {
	const a = left.join(dim(" | "));
	const b = dim(right.join(" | "));
	const gap = total - width(a) - width(b);
	return a + (gap > 1 ? " ".repeat(gap) : "  ") + b;
}

function render(state) {
	const top = [[], []];
	const bottom = [[], []];

	if (state.model) {
		const main = shortModel(state.model);
		const exec = state.execution_model || state.model.execution_model;
		const sub = exec ? shortModel(exec) : "";
		top[0].push(sub ? `${main} > ${sub}` : main);
	}
	const dir = state.workspace?.current_dir || state.cwd || "";
	if (dir) top[0].push(shortDir(dir));

	const running = (state.subagents || []).filter(agent => agent.status === "running").length;
	if (running) top[1].push(`ag ${running}`);
	const usage = state.context_window?.current_usage;
	let all = 0;
	if (usage) {
		const read = usage.cache_read_input_tokens || 0;
		all = read + (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0);
		if (all) top[1].push(`q ${percent((read / all) * 100)}`);
	}
	if (all) top[1].push(`ctx ${percent((all / COMPACT) * 100)}`);
	else if (typeof state.context_window?.used_percentage === "number") {
		top[1].push(`ctx ${percent(state.context_window.used_percentage)}`);
	}

	if (dir && state.vcs?.type === "git") {
		const name = branch(dir);
		if (name) bottom[0].push(name);
	}
	const sessionId = String(state.conversation_id || state.session_id || "").slice(0, 8);
	if (sessionId) bottom[1].push(sessionId);
	const quotas = {};
	for (const [id, bucket] of Object.entries(state.quota || {})) {
		if (bucket.disabled || typeof bucket.remaining_fraction !== "number") continue;
		if (/claude|anthropic|third|3p/i.test(id)) continue;
		const key = /gemini|google/i.test(id) ? "ggl" : id.slice(0, 3).toLowerCase();
		(quotas[key] ||= []).push(percent(Math.max(0, (1 - bucket.remaining_fraction) * 100 - 1e-9)));
	}
	for (const [key, vals] of Object.entries(quotas)) bottom[1].push(`${key} ${vals.join("/")}`);

	const total = state.terminal_width || 0;
	return line(top[0], top[1], total) + "\n" + line(bottom[0], bottom[1], total);
}

try {
	process.stdout.write(render(JSON.parse(fs.readFileSync(0, "utf8"))));
} catch {}
