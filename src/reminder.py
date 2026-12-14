# agy PreInvocation hook: puts reminder.md before the model once per owner message,
# and restores verbatim owner quotes, git status, and reminder.md once after compaction (CHECKPOINT).
# Any failure prints {} and the model call goes on without the reminder.
import json
import os
import re
import subprocess
import sys

COMPACTION_MARKER = "Context was just compacted."
BUDGET = 28000
MESSAGE_LIMIT = 6000
CUT_MARKER = "\n[...cut: full text in transcript_full.jsonl...]\n"
TRUNC_MARKER = "\n[...truncated in transcript.jsonl; transcript_full.jsonl unavailable...]"
GIT_LINES = 50


def read_steps(file_path):
	try:
		with open(file_path, "rb") as f:
			content = f.read().decode("utf-8", "replace")
	except OSError:
		return None
	steps = []
	for row in content.split("\n"):
		if not row:
			continue
		try:
			steps.append(json.loads(row))
		except Exception:
			pass
	return steps


def parse_questions(raw):
	items = raw
	if isinstance(items, str):
		try:
			items = json.loads(items)
		except Exception:
			return ""
	if not isinstance(items, list):
		return ""
	parts = []
	for item in items:
		if not isinstance(item, dict):
			continue
		text = str(item.get("question") or "").strip()
		if text:
			parts.append(text)
	return "\n".join(parts)


def extract_user_content(step, is_full):
	content = str(step.get("content") or "")
	req = re.search(r"<USER_REQUEST>([\s\S]*?)</USER_REQUEST>", content)
	parts = []
	if req:
		body = req.group(1).strip()
		if body:
			parts.append(body)
		meta = re.search(r"<ADDITIONAL_METADATA>([\s\S]*?)</ADDITIONAL_METADATA>", content)
		if meta:
			extra = re.sub(
				r"^\s*The current local time is:[^\n]*\n?",
				"",
				meta.group(1),
				count=1,
				flags=re.MULTILINE,
			).strip()
			if extra:
				parts.append(extra)
	else:
		cleaned = re.sub(r"<USER_SETTINGS_CHANGE>[\s\S]*?</USER_SETTINGS_CHANGE>", "", content)
		cleaned = re.sub(r"<ADDITIONAL_METADATA>[\s\S]*?</ADDITIONAL_METADATA>", "", cleaned).strip()
		if cleaned:
			parts.append(cleaned)
	text = "\n".join(parts).strip()
	if not text:
		return ""
	truncated = step.get("truncated_fields")
	if not is_full and isinstance(truncated, list) and "content" in truncated:
		text += TRUNC_MARKER
	return text


def match_ask_answer(step):
	if not isinstance(step, dict) or step.get("type") != "GENERIC":
		return ""
	found = re.search(r"(?:^|\n)Duration:[^\n]*\n(A1:[\s\S]*)\Z", str(step.get("content") or ""))
	return found.group(1).strip() if found else ""


def extract_owner_entries(steps, is_full):
	entries = []
	for i, step in enumerate(steps):
		if not isinstance(step, dict):
			continue
		if step.get("type") == "USER_INPUT" and step.get("source") == "USER_EXPLICIT":
			body = extract_user_content(step, is_full)
			if body:
				entries.append(body)
		elif isinstance(step.get("tool_calls"), list):
			# Tool results are emitted in positional order immediately after the PLANNER_RESPONSE step.
			for t, call in enumerate(step["tool_calls"]):
				if not isinstance(call, dict) or call.get("name") != "ask_question":
					continue
				next_idx = i + 1 + t
				answer = match_ask_answer(steps[next_idx] if next_idx < len(steps) else None)
				if not answer:
					continue
				args = call.get("args")
				q = parse_questions(args.get("questions") if isinstance(args, dict) else None)
				entries.append(f"[ask_question] {q}\n{answer}" if q else f"[ask_question]\n{answer}")
	return entries


def build_compaction_context(inp, full_steps, fallback_steps, full_path):
	is_full = full_steps is not None
	used_path = full_path if is_full else f"{inp.get('transcriptPath')} (compact fallback; transcript_full.jsonl unavailable)"
	source_steps = full_steps if full_steps is not None else (fallback_steps if fallback_steps is not None else [])
	entries = extract_owner_entries(source_steps, is_full)
	prompts = []
	left = BUDGET
	half = MESSAGE_LIMIT // 2
	for full in reversed(entries):
		part = (full[:half] + CUT_MARKER + full[-half:]) if len(full) > MESSAGE_LIMIT else full
		if len(part) > left:
			break
		left -= len(part)
		prompts.append(f"[{len(prompts) + 1}] {part}")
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
	return "\n".join([
		"<compaction_context>",
		COMPACTION_MARKER + " This restores what the summary may have lost. The user messages below are quotes, not new requests: do not redo finished work, keep working on the current task. Their bans, limits and permissions still hold with their full scope unless a later user message cancelled them. Where the summary differs from them, they win.",
		"",
		"conversation_id: " + (inp.get("conversationId") or ""),
		"transcript_full: " + used_path,
		"",
		"User messages and answers of this session, newest first, verbatim (long ones cut):"
		if is_full
		else "User messages and answers of this session from compact transcript (newest first; long entries may be truncated):",
		"\n\n".join(prompts) or "(none)",
		"",
		"git status --short:",
		git_text,
		"",
		"Earlier turns live in transcript_full.jsonl (read it instead of guessing when details are missing).",
		"</compaction_context>",
	])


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


def is_new_owner_message(inp, steps):
	# invocationNum is 0 at the start of a turn and again when a subagent result wakes the agent.
	inv = inp.get("invocationNum")
	if isinstance(inv, bool) or inv != 0:
		return False
	# A transcript that cannot be read: remind anyway.
	if steps is None:
		return True
	init = inp.get("initialNumSteps")
	if not isinstance(init, (int, float)) or isinstance(init, bool):
		return True
	# The step right before this model call is the owner message only on a new message.
	last = init - 1
	for i in range(len(steps) - 1, -1, -1):
		step = steps[i]
		if not isinstance(step, dict):
			continue
		raw_idx = step.get("step_index")
		if raw_idx is None or isinstance(raw_idx, bool) or raw_idx == "":
			continue
		try:
			idx = float(raw_idx)
		except (TypeError, ValueError):
			continue
		if idx == last:
			return step.get("type") == "USER_INPUT"
	return True


out = {}
try:
	inp = json.loads(sys.stdin.buffer.read().decode("utf-8", "replace"))
	# A subagent conversation has no owner input.
	if isinstance(inp, dict) and inp.get("lastUserInput"):
		tpath = inp.get("transcriptPath")
		steps = read_steps(tpath) if tpath else None
		reminder_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "reminder.md")
		with open(reminder_path, "r", encoding="utf-8") as f:
			text = f.read().strip()
		injected = False
		if steps is not None and has_undelivered_checkpoint(steps):
			full_path = os.path.join(os.path.dirname(tpath), "transcript_full.jsonl")
			full_steps = read_steps(full_path)
			# Double-check against full transcript in case compact transcript truncated the marker.
			if full_steps is None or has_undelivered_checkpoint(full_steps):
				# Place compaction_context first so COMPACTION_MARKER is never truncated, and reminder.md last for recency.
				body = build_compaction_context(inp, full_steps, steps, full_path) + "\n\n" + text
				out = {"injectSteps": [{"systemMessage": {"systemMessage": body}}]}
				injected = True
		if not injected and is_new_owner_message(inp, steps):
			out = {"injectSteps": [{"systemMessage": {"systemMessage": text}}]}
except Exception:
	pass
sys.stdout.write(json.dumps(out, separators=(",", ":")))
