# Shared transcript talk reader for reminder.py, continue (WhatIsLeft), tribunal, and council.
import argparse
import json
import re
import sys

BUDGET = 60000
LIMIT = 90000
MESSAGE_LIMIT = 20000
TAIL = 800
CUT_MARKER = "\n[...cut, recover from transcript_full.jsonl...]\n"
TRUNC_MARKER = "\n[...truncated in transcript.jsonl; transcript_full.jsonl unavailable...]"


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


def extract_user_content(step, is_full=True):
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


def extract_talk(steps, is_full=True):
	entries = []
	for i, step in enumerate(steps):
		if not isinstance(step, dict):
			continue
		step_idx = step.get("step_index", i)
		stype = step.get("type")
		if stype == "USER_INPUT" and step.get("source") == "USER_EXPLICIT":
			body = extract_user_content(step, is_full)
			if body:
				entries.append((step_idx, "owner", body))
		elif stype == "PLANNER_RESPONSE":
			text = str(step.get("content") or "").strip()
			if text:
				truncated = step.get("truncated_fields")
				if not is_full and isinstance(truncated, list) and "content" in truncated:
					text += TRUNC_MARKER
				entries.append((step_idx, "agent", text))
		if isinstance(step.get("tool_calls"), list):
			# Tool results are emitted in positional order immediately after the PLANNER_RESPONSE step.
			for t, call in enumerate(step["tool_calls"]):
				if not isinstance(call, dict) or call.get("name") != "ask_question":
					continue
				next_idx = i + 1 + t
				ans_step = steps[next_idx] if next_idx < len(steps) else None
				answer = match_ask_answer(ans_step)
				if not answer:
					continue
				args = call.get("args")
				q = parse_questions(args.get("questions") if isinstance(args, dict) else None)
				ans_idx = ans_step.get("step_index", step_idx) if isinstance(ans_step, dict) else step_idx
				body = f"[ask_question] {q}\n{answer}" if q else f"[ask_question]\n{answer}"
				entries.append((ans_idx, "owner", body))
	return entries


def _cut_message(text, msg_limit):
	if len(text) <= msg_limit:
		return text
	half = msg_limit // 2
	return text[:half] + CUT_MARKER + text[-half:]


def _tail_message(text, tail_len):
	if len(text) <= tail_len:
		return text
	return CUT_MARKER + text[-tail_len:]


def render_compaction_talk(entries, budget=BUDGET, limit=LIMIT, msg_limit=MESSAGE_LIMIT, tail=TAIL):
	# Matches omp-lite compaction-context.js: owner words first, then newest-first answered
	# agent replies, then unanswered agent replies, then trim oldest turns at "\n<owner>\n".
	texts = [_cut_message(text, msg_limit) if role == "owner" else text for _, role, text in entries]
	left = budget
	for i, (_, role, _) in enumerate(entries):
		if role == "owner":
			left -= len(texts[i])
	answered = []
	unanswered = []
	for i in range(len(entries) - 1, -1, -1):
		if entries[i][1] != "agent":
			continue
		is_answered = i + 1 >= len(entries) or entries[i + 1][1] != "agent"
		if is_answered:
			answered.append(i)
		else:
			unanswered.append(i)
	for i in answered + unanswered:
		left -= len(texts[i])
		if left < 0:
			is_answered = i + 1 >= len(entries) or entries[i + 1][1] != "agent"
			texts[i] = _tail_message(texts[i], tail) if is_answered else ""
	blocks = [
		f"<{role}>\n{texts[i]}\n</{role}>"
		for i, (_, role, _) in enumerate(entries)
		if texts[i]
	]
	all_text = "\n".join(blocks)
	cut_head = False
	start = 0
	if len(all_text) > limit:
		cut_head = True
		found = all_text.find("\n<owner>\n", len(all_text) - limit)
		start = found if found >= 0 else len(all_text) - limit
	whole = (not cut_head) and all(texts[i] == entries[i][2] for i in range(len(entries)))
	xml_text = (CUT_MARKER if cut_head else "") + all_text[start:]
	return xml_text, whole


def format_talk(entries):
	parts = [f"#{step_idx} | {role}:\n{text}\n" for step_idx, role, text in entries]
	return "\n".join(parts)


def format_order(entries, from_text=None):
	start_idx = 0
	if from_text:
		needle = re.sub(r"\s+", "", from_text).lower()
		found = -1
		for i, (_, role, text) in enumerate(entries):
			if role == "owner" and needle in re.sub(r"\s+", "", text).lower():
				found = i
				break
		if found < 0:
			openings = [
				f"#{step_idx}: {text.splitlines()[0][:80]}"
				for step_idx, role, text in entries
				if role == "owner"
			]
			listing = "\n".join(openings) if openings else "(no owner entries)"
			raise ValueError(f"--from {from_text!r} not found. Owner entries:\n{listing}")
		start_idx = found
	parts = []
	for i in range(start_idx, len(entries)):
		step_idx, role, text = entries[i]
		if role != "owner":
			continue
		if i > 0 and entries[i - 1][1] == "agent":
			prev_idx, _, prev_text = entries[i - 1]
			parts.append(f"(prev agent #{prev_idx}):\n{prev_text.strip()}\n")
		parts.append(f"#{step_idx} | {role}:\n{text}\n")
	return "\n".join(parts)


def main(argv=None):
	parser = argparse.ArgumentParser(description="Read owner/agent talk from agy transcript JSONL.")
	parser.add_argument("transcript", help="Path to transcript_full.jsonl")
	parser.add_argument("--from", dest="from_text", default=None, help="Case-insensitive substring in owner entry to start from (--mode order)")
	parser.add_argument("--mode", choices=("talk", "order"), default="talk", help="Output mode")
	args = parser.parse_args(argv)
	steps = read_steps(args.transcript)
	if steps is None:
		sys.stderr.write(f"error: cannot read {args.transcript}\n")
		return 1
	entries = extract_talk(steps, is_full=True)
	try:
		output = format_order(entries, args.from_text) if args.mode == "order" else format_talk(entries)
	except ValueError as err:
		sys.stderr.write(f"error: {err}\n")
		return 1
	sys.stdout.buffer.write(output.encode("utf-8", "replace"))
	return 0


if __name__ == "__main__":
	raise SystemExit(main())
