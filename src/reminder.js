// agy PreInvocation hook: puts reminder.md before the model once per owner message.
// Any failure prints {} and the model call goes on without the reminder.
const fs = require("fs");
const path = require("path");

function isNewOwnerMessage(input) {
	// A subagent conversation has no owner input.
	if (!input.lastUserInput) return false;
	// invocationNum is 0 at the start of a turn and again when a subagent result wakes the agent.
	if (input.invocationNum !== 0) return false;
	// The step right before this model call is the owner message only on a new message.
	const last = input.initialNumSteps - 1;
	// A transcript that cannot be read: remind anyway.
	try {
		const lines = fs.readFileSync(input.transcriptPath, "utf8").split("\n").filter(Boolean);
		for (let i = lines.length - 1; i >= 0; i--) {
			const step = JSON.parse(lines[i]);
			if (Number(step.step_index) === last) return step.type === "USER_INPUT";
		}
	} catch {}
	return true;
}

let out = {};
try {
	const input = JSON.parse(fs.readFileSync(0, "utf8"));
	if (isNewOwnerMessage(input)) {
		const text = fs.readFileSync(path.join(__dirname, "reminder.md"), "utf8").trim();
		out = { injectSteps: [{ systemMessage: { systemMessage: text } }] };
	}
} catch {}
process.stdout.write(JSON.stringify(out));
