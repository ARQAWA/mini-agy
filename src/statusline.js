// agy status line, two lines. Top: model and effort, folder; right: subagents, cache hit, context.
// Bottom: git branch; right: quota.
const fs = require("fs");
const os = require("os");
const { execFileSync } = require("child_process");

const dim = text => `\x1b[2m${text}\x1b[22m`;
const width = text => text.replace(/\x1b\[[0-9;]*m/g, "").length;
const percent = value => `${Math.round(value)}%`;

function branch(dir) {
	try {
		return execFileSync("git", ["-C", dir, "branch", "--show-current"], {
			encoding: "utf8", timeout: 1000, stdio: ["ignore", "pipe", "ignore"],
		}).trim();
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
		const name = String(state.model.display_name || state.model.id).replace(/\s*\([^)]*\)$/, "");
		top[0].push(state.model.effort ? `${name} ${state.model.effort}` : name);
	}
	const dir = state.workspace?.current_dir || state.cwd || "";
	if (dir) top[0].push(dir.startsWith(os.homedir()) ? "~" + dir.slice(os.homedir().length) : dir);

	const running = (state.subagents || []).filter(agent => agent.status === "running").length;
	if (running) top[1].push(`agents ${running}`);
	const usage = state.context_window?.current_usage;
	if (usage) {
		const read = usage.cache_read_input_tokens || 0;
		const all = read + (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0);
		if (all) top[1].push(`cache ${percent((read / all) * 100)}`);
	}
	if (typeof state.context_window?.used_percentage === "number") {
		top[1].push(`ctx ${percent(state.context_window.used_percentage)}`);
	}

	if (dir && state.vcs?.type === "git") {
		const name = branch(dir);
		if (name) bottom[0].push(name);
	}
	for (const [id, bucket] of Object.entries(state.quota || {})) {
		if (bucket.disabled || typeof bucket.remaining_fraction !== "number") continue;
		bottom[1].push(`${id} ${percent(bucket.remaining_fraction * 100)}`);
	}

	const total = state.terminal_width || 0;
	return line(top[0], top[1], total) + "\n" + line(bottom[0], bottom[1], total);
}

try {
	process.stdout.write(render(JSON.parse(fs.readFileSync(0, "utf8"))));
} catch {}
