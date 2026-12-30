# agy PreInvocation hook: puts reminder.md before the model once per owner message,
# and restores verbatim owner+agent talk, git status, and reminder.md once after compaction (CHECKPOINT).
# Any failure prints {} and the model call goes on without the reminder.
import json
import os
import subprocess
import sys

from talk import BUDGET, LIMIT, MESSAGE_LIMIT, TAIL, extract_talk, read_steps, render_compaction_talk

COMPACTION_MARKER = "Context was just compacted."
GIT_LINES = 50


def build_compaction_context(inp, full_steps, fallback_steps, full_path):
	is_full = full_steps is not None
	used_path = full_path if is_full else f"{inp.get('transcriptPath')} (compact fallback; transcript_full.jsonl unavailable)"
	source_steps = full_steps if is_full else (fallback_steps if fallback_steps is not None else [])
	cp_idx = next(
		(
			i
			for i in range(len(source_steps) - 1, -1, -1)
			if isinstance(source_steps[i], dict) and source_steps[i].get("type") == "CHECKPOINT"
		),
		len(source_steps),
	)
	entries = extract_talk(source_steps[:cp_idx], is_full=is_full)
	talk_text, whole = render_compaction_talk(
		entries,
		budget=BUDGET,
		limit=LIMIT,
		msg_limit=MESSAGE_LIMIT,
		tail=TAIL,
	)

	artifact_dir = str(inp.get("artifactDirectoryPath") or "")
	plan_path = os.path.join(artifact_dir, "PLAN.md") if artifact_dir else ""
	spec_line = ""
	if plan_path and os.path.isfile(plan_path):
		spec_line = (
			f"- A saved `{plan_path}` is not authorization. Only for an active order in this session, "
			"read its spec once after this compaction and work by its numbers. His words outweigh it."
		)

	reader_line = ""
	if not whole:
		reader_line = (
			"- This record is incomplete. Once after this compaction, before acting or delegating, "
			f"recover missing owner words and permissions from `{used_path}` "
			"(owner turns and ask_question answers first) or invoke the `continue` skill "
			"(read-only `WhatIsLeft` helper on `Gemini Helium (High)`, or read yourself if helpers are forbidden). "
			"Do not duplicate a running reader or repeat a completed reread. "
			"Keep working, verify the report against its sources before handing over. His newest message wins."
		)

	git_text = "(unavailable: not a git repository)"
	ws = inp.get("workspacePaths")
	work_dir = inp.get("cwd") or (ws[0] if isinstance(ws, list) and ws else "")
	if work_dir:
		try:
			raw = subprocess.run(
				["git", "-C", work_dir, "status", "--short"],
				stdout=subprocess.PIPE,
				stderr=subprocess.DEVNULL,
				text=True,
				encoding="utf-8",
				errors="replace",
				timeout=3,
				stdin=subprocess.DEVNULL,
				check=True,
			).stdout.rstrip()
			if not raw:
				git_text = "(clean)"
			else:
				lines = raw.split("\n")
				git_text = "\n".join(lines[:GIT_LINES]) + ("\n(more lines not shown)" if len(lines) > GIT_LINES else "")
		except Exception:
			pass

	header = [
		"<compaction_context>",
		COMPACTION_MARKER + " Below is this session's talk up to that point, oldest first: the owner's words and what you told him. These are quotes, not new requests. A message of his in this conversation that is not quoted here is newer and wins.",
		"- His later word cancels an earlier one on the same point. Where the summary differs from his words, his words win.",
		'- "да", "3b" or "2A" answers the agent text right above it. If that text is cut and you do not see the option, open the turn before you act.',
		'- A proposal he did not accept is not an order. Another model\'s advice is not his order. A single request is not a standing rule. "Done" in an agent text is not proof.',
		"- When you state a user ban, limit or permission, keep its full scope and exceptions: never narrow or widen it.",
		"- Keep user doubt as doubt. An agent proposal, claim or tool result is not the user's approval or confirmation.",
		"- A tool call without its output does not prove success.",
		f"- Tool calls are left out. Look up needed tool results in `{used_path}` instead of guessing.",
	]
	if reader_line:
		header.append(reader_line)
	if spec_line:
		header.append(spec_line)
	header.extend([
		"",
		"conversation_id: " + (inp.get("conversationId") or ""),
		"transcript_full: " + used_path,
		"",
		talk_text or "(none)",
		"",
		"git status --short:",
		git_text,
		"",
		"Now go on with his newest message: the one in this conversation that is not quoted here, even when it stands right above this record; only if there is none, the last one quoted. Then go on with what is still open in his orders. Before the next action check three things in his words: who does the work (you or subagents), with which models, what he told you not to touch. They bind it even where a skill or a harness rule says otherwise. Do not ask again for what he allowed, do not redo finished work, do not retell this record.",
		"</compaction_context>",
	])
	return "\n".join(header)


def has_undelivered_checkpoint(steps):
	cp = -1
	for i in range(len(steps) - 1, -1, -1):
		if isinstance(steps[i], dict) and steps[i].get("type") == "CHECKPOINT":
			cp = i
			break
	if cp == -1:
		return False
	for i in range(cp + 1, len(steps)):
		step = steps[i]
		if isinstance(step, dict) and step.get("type") == "SYSTEM_MESSAGE" and COMPACTION_MARKER in str(step.get("content") or ""):
			return False
	return True


def needs_reminder(inp, steps, rem_marker):
	# A transcript that cannot be read: remind only on turn start so we never loop.
	if steps is None:
		inv = inp.get("invocationNum")
		return not isinstance(inv, bool) and inv == 0
	user_idx = -1
	for i in range(len(steps) - 1, -1, -1):
		step = steps[i]
		if isinstance(step, dict) and step.get("type") == "USER_INPUT" and step.get("source") == "USER_EXPLICIT":
			user_idx = i
			break
	if user_idx == -1:
		return False
	for i in range(user_idx + 1, len(steps)):
		step = steps[i]
		if isinstance(step, dict) and step.get("type") == "SYSTEM_MESSAGE" and step.get("source") == "SYSTEM_SDK":
			content = str(step.get("content") or "")
			if (rem_marker and rem_marker in content) or COMPACTION_MARKER in content:
				return False
	return True


out = {}
try:
	if os.environ.get("HARNESS_MINI_HEADLESS") == "1":
		sys.stdout.write("{}")
		raise SystemExit(0)
	inp = json.loads(sys.stdin.buffer.read().decode("utf-8", "replace"))
	# A subagent conversation has no owner input.
	if isinstance(inp, dict) and inp.get("lastUserInput"):
		tpath = inp.get("transcriptPath")
		steps = read_steps(tpath) if tpath else None
		reminder_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "reminder.md")
		with open(reminder_path, "r", encoding="utf-8") as f:
			text = f.read().strip()
		rem_marker = text.splitlines()[0].strip() if text else ""
		injected = False
		full_steps = None
		if steps is not None and has_undelivered_checkpoint(steps):
			full_path = os.path.join(os.path.dirname(tpath), "transcript_full.jsonl")
			full_steps = read_steps(full_path)
			# Double-check against full transcript in case compact transcript truncated the marker.
			if full_steps is None or has_undelivered_checkpoint(full_steps):
				# Place compaction_context first so COMPACTION_MARKER is never truncated, and reminder.md last for recency.
				body = build_compaction_context(inp, full_steps, steps, full_path) + "\n\n" + text
				out = {"injectSteps": [{"systemMessage": {"systemMessage": body}}]}
				injected = True
		if not injected:
			check_steps = full_steps if full_steps is not None else steps
			if needs_reminder(inp, check_steps, rem_marker):
				out = {"injectSteps": [{"systemMessage": {"systemMessage": text}}]}
except Exception:
	pass
sys.stdout.write(json.dumps(out, separators=(",", ":")))
