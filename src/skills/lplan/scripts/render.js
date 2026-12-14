#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const out = process.argv[2];
if (!out) { console.error("Missing output path"); process.exit(1); }

const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = s => esc(s).replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
const paras = s => String(s).trim().split(/\r?\n\s*\r?\n/).map(p => `<p>${fmt(p.trim()).replace(/\r?\n/g, "<br>")}</p>`).join("\n        ");
const put = (tpl, key, val) => tpl.split(`{{${key}}}`).join(String(val));

const data = JSON.parse(fs.readFileSync(0, "utf8"));
if (!Number.isInteger(data.round) || data.round < 1) throw new Error("Invalid round");
if (typeof data.task !== "string" || !data.task.trim()) throw new Error("Invalid task");
if (typeof data.context !== "string" || !data.context.trim()) throw new Error("Invalid context");
if (!Array.isArray(data.proposals) || !data.proposals.length) throw new Error("Invalid proposals");

const tpl = fs.readFileSync(path.join(__dirname, "..", "fallback-render.html"), "utf8").replace(/<!--[\s\S]*?-->\s*/g, "");
const secMatch = tpl.match(/<section class="proposal"[\s\S]*?<\/section>/);
const liMatch = secMatch?.[0].match(/<li><span class="letter">[\s\S]*?<\/li>/);
if (!secMatch || !liMatch) throw new Error("Template markers missing");

const sections = data.proposals.map((p, idx) => {
	if (!p || typeof p.proposal !== "string" || !p.proposal.trim() || typeof p.title !== "string" || !p.title.trim() || typeof p.rationale !== "string" || !p.rationale.trim()) {
		throw new Error("Invalid proposal #" + (idx + 1));
	}
	if (!Array.isArray(p.alternatives) || !p.alternatives.length || p.alternatives.length > 26 || p.alternatives.some(a => typeof a !== "string" || !a.trim())) {
		throw new Error("Invalid alternatives in proposal #" + (idx + 1));
	}
	const items = p.alternatives.map((a, i) => put(put(liMatch[0], "LETTER", String.fromCharCode(65 + i)), "ALTERNATIVE", fmt(a))).join("\n          ");
	let sec = secMatch[0].split(liMatch[0]).join(items).split("<p>{{RATIONALE}}</p>").join(paras(p.rationale));
	for (const [k, v] of [["N", idx + 1], ["PROPOSAL", fmt(p.proposal)], ["BACKGROUND_TITLE", fmt(p.title)]]) sec = put(sec, k, v);
	return sec;
}).join("\n\n  ");

let html = tpl.split(secMatch[0]).join(sections);
for (const [k, v] of [["ROUND", data.round], ["TASK", esc(data.task)], ["ONE_SENTENCE_CONTEXT", fmt(data.context)]]) html = put(html, k, v);

const count = re => (html.match(re) || []).length;
if (/\{\{(?:TASK|ROUND|ONE_SENTENCE_CONTEXT|N|PROPOSAL|BACKGROUND_TITLE|RATIONALE|LETTER|ALTERNATIVE|PLACEHOLDER)\}\}/.test(html)) throw new Error("Unreplaced placeholder");
if (/<details\b[^>]*\bopen\b/i.test(html)) throw new Error("Details must start collapsed");
if (!html.includes("function openTarget()")) throw new Error("Missing openTarget script");
if (count(/<section class="proposal"/g) !== data.proposals.length || count(/<details>/g) !== data.proposals.length || count(/<\/details>/g) !== data.proposals.length) {
	throw new Error("Proposal/details count mismatch");
}
for (let i = 1; i <= data.proposals.length; i++) if (!html.includes(`id="p${i}"`)) throw new Error("Missing anchor #p" + i);

fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, html, "utf8");
const base = pathToFileURL(path.resolve(out)).href;
for (let i = 1; i <= data.proposals.length; i++) console.log(`${i}: ${base}#p${i}`);
