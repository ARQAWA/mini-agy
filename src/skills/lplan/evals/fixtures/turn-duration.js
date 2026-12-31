// Ported from pi-response-duration 1.0.1 (MIT, copyright 2026 tech-msc).
const TYPE = "omp-lite.turn-duration";
const label = ms => {
	const seconds = Math.max(1, Math.ceil(ms / 1000)), minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
	return `${hours ? `${hours}h ` : ""}${minutes % 60 ? `${minutes % 60}m ` : ""}${seconds % 60}s`;
};

export default function turnDuration(pi) {
	let started, running = false;
	pi.registerMessageRenderer(TYPE, (message, _options, theme) => ({
		isTranscriptBlockCompact: () => true,
		render: () => [theme.style("faint", String(message.content?.[0]?.text ?? ""))],
	}));
	pi.on("input", () => { if (!running) started = performance.now(); });
	pi.on("agent_start", () => { running = true; });
	for (const event of ["session_clear", "session_switch", "session_branch"]) pi.on(event, () => { started = undefined; running = false; });
	pi.on("agent_end", (event, ctx) => {
		if (ctx.agent?.kind !== "main") return;
		if (event.willContinue) return;
		running = false;
		const start = started;
		started = undefined;
		if (start === undefined || ctx.mode !== "tui" || !event.messages?.some(message => message?.role === "assistant")) return;
		const mark = { customType: TYPE, content: [{ type: "text", text: `⏱ ${label(performance.now() - start)}` }], display: true, excludeFromContext: true };
		ctx.setTimeout(() => pi.sendMessage(mark, { deliverAs: "nextTurn" }), 0);
	});
}
