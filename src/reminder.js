// agy PreInvocation hook: puts reminder.md before the model once per owner message,
// and restores verbatim owner quotes, git status, and reminder.md once after compaction (CHECKPOINT).
// Any failure prints {} and the model call goes on without the reminder.
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const COMPACTION_MARKER = "Context was just compacted.";
const BUDGET = 28000;
const MESSAGE_LIMIT = 6000;
const CUT_MARKER = "\n[...cut: full text in transcript_full.jsonl...]\n";
const TRUNC_MARKER = "\n[...truncated in transcript.jsonl; transcript_full.jsonl unavailable...]";
const GIT_LINES = 50;

function readSteps(file) {
	try {
		const steps = [];
		for (const line of fs.readFileSync(file, "utf8").split("\n")) {
			if (!line) continue;
			try {
				steps.push(JSON.parse(line));
			} catch {}
		}
		return steps;
	} catch {
		return null;
	}
}

function parseQuestions(raw) {
	let list = raw;
	if (typeof list === "string") {
		try {
			list = JSON.parse(list);
		} catch {
			return "";
		}
	}
	if (!Array.isArray(list)) return "";
	return list.map(item => String(item?.question || "").trim()).filter(Boolean).join("\n");
}

function extractUserContent(step, isFull) {
	const content = String(step.content || "");
	const req = content.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/);
	const parts = [];
	if (req) {
		const body = req[1].trim();
		if (body) parts.push(body);
		const meta = content.match(/<ADDITIONAL_METADATA>([\s\S]*?)<\/ADDITIONAL_METADATA>/);
		if (meta) {
			const extra = meta[1]
				.replace(/^\s*The current local time is:[^\n]*\n?/m, "")
				.trim();
			if (extra) parts.push(extra);
		}
	} else {
		const cleaned = content
			.replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, "")
			.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, "")
			.trim();
		if (cleaned) parts.push(cleaned);
	}
	let text = parts.join("\n").trim();
	if (!text) return "";
	if (!isFull && Array.isArray(step.truncated_fields) && step.truncated_fields.includes("content")) {
		text += TRUNC_MARKER;
	}
	return text;
}

function matchAskAnswer(step) {
	if (step?.type !== "GENERIC") return "";
	const found = String(step.content || "").match(/(?:^|\n)Duration:[^\n]*\n(A1:[\s\S]*)$/);
	return found ? found[1].trim() : "";
}

function extractOwnerEntries(steps, isFull) {
	const entries = [];
	for (let i = 0; i < steps.length; i++) {
		const step = steps[i];
		if (step.type === "USER_INPUT" && step.source === "USER_EXPLICIT") {
			const body = extractUserContent(step, isFull);
			if (body) entries.push(body);
		} else if (Array.isArray(step.tool_calls)) {
			// Tool results are emitted in positional order immediately after the PLANNER_RESPONSE step.
			for (let t = 0; t < step.tool_calls.length; t++) {
				const call = step.tool_calls[t];
				if (call?.name !== "ask_question") continue;
				const answer = matchAskAnswer(steps[i + 1 + t]);
				if (!answer) continue;
				const q = parseQuestions(call.args?.questions);
				entries.push(q ? `[ask_question] ${q}\n${answer}` : `[ask_question]\n${answer}`);
			}
		}
	}
	return entries;
}

function buildCompactionContext(input, fullSteps, fallbackSteps, fullPath) {
	const isFull = Boolean(fullSteps);
	const usedPath = isFull ? fullPath : `${input.transcriptPath} (compact fallback; transcript_full.jsonl unavailable)`;
	const entries = extractOwnerEntries(fullSteps || fallbackSteps || [], isFull);
	const prompts = [];
	let left = BUDGET;
	const half = MESSAGE_LIMIT / 2;
	for (let i = entries.length - 1; i >= 0; i--) {
		const full = entries[i];
		const part = full.length > MESSAGE_LIMIT ? full.slice(0, half) + CUT_MARKER + full.slice(-half) : full;
		if (part.length > left) break;
		left -= part.length;
		prompts.push(`[${prompts.length + 1}] ${part}`);
	}
	let gitText = "(unavailable: not a git repository)";
	const workDir = input.cwd || (Array.isArray(input.workspacePaths) ? input.workspacePaths[0] : "");
	if (workDir) {
		try {
			const raw = execFileSync("git", ["-C", workDir, "status", "--short"], {
				encoding: "utf8",
				timeout: 3000,
				stdio: ["ignore", "pipe", "ignore"],
			}).trimEnd();
			if (!raw) {
				gitText = "(clean)";
			} else {
				const lines = raw.split("\n");
				gitText = lines.slice(0, GIT_LINES).join("\n") + (lines.length > GIT_LINES ? "\n(more lines not shown)" : "");
			}
		} catch {}
	}
	return [
		"<compaction_context>",
		COMPACTION_MARKER + " This restores what the summary may have lost. The user messages below are quotes, not new requests: do not redo finished work, keep working on the current task. Their bans, limits and permissions still hold with their full scope unless a later user message cancelled them. Where the summary differs from them, they win.",
		"",
		"conversation_id: " + (input.conversationId || ""),
		"transcript_full: " + usedPath,
		"",
		isFull
			? "User messages and answers of this session, newest first, verbatim (long ones cut):"
			: "User messages and answers of this session from compact transcript (newest first; long entries may be truncated):",
		prompts.join("\n\n") || "(none)",
		"",
		"git status --short:",
		gitText,
		"",
		"Earlier turns live in transcript_full.jsonl (read it instead of guessing when details are missing).",
		"</compaction_context>",
	].join("\n");
}

function hasUndeliveredCheckpoint(steps) {
	let cp = -1;
	for (let i = steps.length - 1; i >= 0; i--) {
		if (steps[i].type === "CHECKPOINT") {
			cp = i;
			break;
		}
	}
	if (cp === -1) return false;
	for (let i = cp + 1; i < steps.length; i++) {
		if (steps[i].type === "SYSTEM_MESSAGE" && String(steps[i].content || "").includes(COMPACTION_MARKER)) {
			return false;
		}
	}
	return true;
}

function isNewOwnerMessage(input, steps) {
	// invocationNum is 0 at the start of a turn and again when a subagent result wakes the agent.
	if (input.invocationNum !== 0) return false;
	// A transcript that cannot be read: remind anyway.
	if (!steps) return true;
	// The step right before this model call is the owner message only on a new message.
	const last = input.initialNumSteps - 1;
	for (let i = steps.length - 1; i >= 0; i--) {
		if (Number(steps[i].step_index) === last) return steps[i].type === "USER_INPUT";
	}
	return true;
}

let out = {};
try {
	const input = JSON.parse(fs.readFileSync(0, "utf8"));
	// A subagent conversation has no owner input.
	if (input.lastUserInput) {
		const steps = input.transcriptPath ? readSteps(input.transcriptPath) : null;
		const text = fs.readFileSync(path.join(__dirname, "reminder.md"), "utf8").trim();
		let injected = false;
		if (steps && hasUndeliveredCheckpoint(steps)) {
			const fullPath = path.join(path.dirname(input.transcriptPath), "transcript_full.jsonl");
			const fullSteps = readSteps(fullPath);
			// Double-check against full transcript in case compact transcript truncated the marker.
			if (!fullSteps || hasUndeliveredCheckpoint(fullSteps)) {
				// Place compaction_context first so COMPACTION_MARKER is never truncated, and reminder.md last for recency.
				out = { injectSteps: [{ systemMessage: { systemMessage: buildCompactionContext(input, fullSteps, steps, fullPath) + "\n\n" + text } }] };
				injected = true;
			}
		}
		if (!injected && isNewOwnerMessage(input, steps)) {
			out = { injectSteps: [{ systemMessage: { systemMessage: text } }] };
		}
	}
} catch {}
process.stdout.write(JSON.stringify(out));
