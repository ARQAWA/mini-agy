#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const tag = process.argv[2] ?? "";
if (!/^[\p{L}\p{N}_-]+$/u.test(tag)) { console.error("Usage: render.js <tag>, a short name of the task, not a path"); process.exit(1); }

const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = s => esc(s).replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>").replace(/\r?\n/g, "<br>");
const paras = s => String(s).trim().split(/\r?\n\s*\r?\n/).map(p => `<p>${fmt(p.trim())}</p>`).join("\n        ");
// One pass per level: a {{...}} inside the user's own text stays text.
const fill = (tpl, values) => tpl.replace(/\{\{(\w+)\}\}/g, (mark, key) => {
	if (!(key in values)) throw new Error("Unreplaced placeholder " + mark);
	return values[key];
});

const data = JSON.parse(fs.readFileSync(0, "utf8"));
if (!Number.isInteger(data.round) || data.round < 1) throw new Error("Invalid round");
if (typeof data.task !== "string" || !data.task.trim()) throw new Error("Invalid task");
if (typeof data.context !== "string" || !data.context.trim()) throw new Error("Invalid context");
if (!Array.isArray(data.proposals)) throw new Error("Invalid proposals");

const tpl = fs.readFileSync(path.join(__dirname, "..", "fallback-render.html"), "utf8").replace(/<!--[\s\S]*?-->\s*/g, "");
const section = tpl.match(/<section class="proposal"[\s\S]*?<\/section>/)?.[0];
const item = section?.match(/<li><span class="letter">[\s\S]*?<\/li>/)?.[0];
if (!item) throw new Error("Template markers missing");

const proposals = data.proposals.map((p, idx) => {
	if (!p || [p.problem, p.proposal, p.solution, p.title, p.rationale].some(text => typeof text !== "string" || !text.trim())) {
		throw new Error("Invalid proposal #" + (idx + 1));
	}
	if (!Array.isArray(p.alternatives) || !p.alternatives.length || p.alternatives.length > 26 || p.alternatives.some(a => [a?.option, a?.good, a?.passed].some(text => typeof text !== "string" || !text.trim()))) {
		throw new Error("Invalid alternatives in proposal #" + (idx + 1));
	}
	const alternatives = p.alternatives.map((a, i) => fill(item, { LETTER: String.fromCharCode(65 + i), OPTION: fmt(a.option), GOOD: fmt(a.good), PASSED: fmt(a.passed) }));
	return fill(section.replace(item, "{{ALTERNATIVES}}"), {
		PROBLEM: fmt(p.problem), PROPOSAL: fmt(p.proposal), SOLUTION: fmt(p.solution), RATIONALE: paras(p.rationale), BACKGROUND_TITLE: fmt(p.title), ALTERNATIVES: alternatives.join("\n      "),
	});
});

// A code span counts as one word. Check the same fields that go into the chat.
const wrongTexts = [data.task, data.context, ...data.proposals.flatMap(p => [
	p.proposal, p.problem, p.solution, p.title, p.rationale, ...p.alternatives.flatMap(a => [a.option, a.good, a.passed]),
])].flatMap(text => text.split(/\r?\n\s*\r?\n/)).flatMap(text => {
	const plain = text.replace(/`[^`\n]+`/g, "code").replace(/\*\*/g, "");
	const sentences = plain.split(/(?<=[.!?])\s+|\n/).filter(sentence => sentence.trim());
	return [
		...sentences.filter(s => (s.match(/[\p{L}\p{N}]\S*/gu) ?? []).length > 8).map(s => "past 8 words: " + s),
		...(sentences.length > 4 ? ["past 4 sentences: " + text] : []),
		...(/[«»—→]/.test(text) ? ["quotes, long dash or arrow: " + text] : []),
	];
});
if (wrongTexts.length) { console.error(wrongTexts.join("\n")); process.exit(1); }

const html = fill(tpl.replace(section, "{{PROPOSALS}}"), {
	TITLE: esc(data.task.replace(/\*\*|`/g, "")), TASK: fmt(data.task), ONE_SENTENCE_CONTEXT: fmt(data.context), ROUND: data.round, PROPOSALS: proposals.join("\n\n  "),
});

// A name already taken belongs to an earlier page whose link must keep working.
const name = path.join(os.tmpdir(), `lplan-${tag}-round-${data.round}`);
let out = `${name}.html`;
for (let i = 2; fs.existsSync(out); i++) out = `${name}-${i}.html`;
fs.writeFileSync(out, html, { flag: "wx" });
console.log([pathToFileURL(out).href, ...data.proposals.map((p, i) => `${i + 1}. ${p.proposal}`)].join("\n"));
