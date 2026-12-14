# agy status line, two lines. Top: model and effort, folder; right: subagents, cache hit, context.
# Bottom: git branch; right: session id, google quota.
import json
import math
import os
import re
import subprocess
import sys

ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")
EFFORT = {"low": "lw", "medium": "md", "high": "hi", "xhigh": "xh", "max": "mx"}
MODEL_WORD = {"sonnet": "sonn", "haiku": "haik", "hydrogen": "hydr", "flash": "flsh"}
COMPACT = 400000


def dim(text):
	return f"\x1b[2m{text}\x1b[22m"


def width(text):
	return len(ANSI_RE.sub("", text))


def percent(value):
	return f"{math.ceil(value)}%"


def is_num(value):
	return isinstance(value, (int, float)) and not isinstance(value, bool)


def short_model(model):
	if not isinstance(model, dict):
		return ""
	name = str(model.get("display_name") or model.get("id") or "")
	name = re.sub(r"\s*\([^)]*\)\Z", "", name).lower()
	name = re.sub(r"^(gemini|claude|openai|anthropic|google)\s+", "", name).strip()
	# Move leading version after the model word: "4 hydrogen" -> "hydrogen 4".
	name = re.sub(r"^(\d+(?:\.\d+)?)\s+([a-z]+)(.*)\Z", r"\2 \1\3", name)
	name = re.sub(r"^[a-z]+", lambda m: MODEL_WORD.get(m.group(0), m.group(0)[:4]), name)
	raw_effort = model.get("effort")
	effort = ""
	if raw_effort:
		key = str(raw_effort).lower()
		effort = EFFORT.get(key, key)
	return f"{name} {effort}" if effort else name


def short_dir(dir_path, max_len=26):
	home = os.path.expanduser("~")
	text = ("~" + dir_path[len(home):]) if home and dir_path.startswith(home) else dir_path
	return "..." + text[-(max_len - 3):] if len(text) > max_len else text


def branch(dir_path):
	try:
		out = subprocess.run(
			["git", "-C", dir_path, "status", "--porcelain=v2", "--branch"],
			stdout=subprocess.PIPE,
			stderr=subprocess.DEVNULL,
			text=True,
			encoding="utf-8",
			errors="replace",
			timeout=1,
			stdin=subprocess.DEVNULL,
			check=True,
		).stdout
		head = ""
		ahead = 0
		behind = 0
		dirty = 0
		for row in re.split(r"\r?\n", out):
			if not row:
				continue
			if row.startswith("# branch.head "):
				head = row[14:]
			elif row.startswith("# branch.ab "):
				match = re.search(r"\+(\d+)\s+-(\d+)", row)
				if match:
					ahead = int(match.group(1))
					behind = int(match.group(2))
			elif not row.startswith("#"):
				dirty += 1
		if not head or head == "(detached)":
			return ""
		parts = [head]
		if ahead:
			parts.append(f"+{ahead}")
		if behind:
			parts.append(f"-{behind}")
		if dirty:
			parts.append(f"*{dirty}")
		return " ".join(parts)
	except Exception:
		return ""


def line(left, right, total):
	a = dim(" | ").join(left)
	b = dim(" | ".join(right))
	gap = total - width(a) - width(b)
	return a + (" " * int(gap) if gap > 1 else "  ") + b


def render(state):
	if not isinstance(state, dict):
		return ""
	top = [[], []]
	bottom = [[], []]

	model = state.get("model")
	if isinstance(model, dict):
		main = short_model(model)
		exec_model = state.get("execution_model") or model.get("execution_model")
		sub = short_model(exec_model) if exec_model else ""
		top[0].append(f"{main} > {sub}" if sub else main)
	workspace = state.get("workspace")
	dir_path = (workspace.get("current_dir") if isinstance(workspace, dict) else None) or state.get("cwd") or ""
	if dir_path:
		top[0].append(short_dir(dir_path))

	subagents = state.get("subagents")
	running = sum(
		1
		for agent in (subagents if isinstance(subagents, list) else [])
		if isinstance(agent, dict) and agent.get("status") == "running"
	)
	if running:
		top[1].append(f"ag {running}")
	cw = state.get("context_window") if isinstance(state.get("context_window"), dict) else {}
	usage = cw.get("current_usage")
	all_tokens = 0
	if isinstance(usage, dict):
		read = usage.get("cache_read_input_tokens") or 0
		all_tokens = read + (usage.get("input_tokens") or 0) + (usage.get("cache_creation_input_tokens") or 0)
		if all_tokens:
			top[1].append(f"q {percent((read / all_tokens) * 100)}")
	if all_tokens:
		top[1].append(f"ctx {percent((all_tokens / COMPACT) * 100)}")
	elif is_num(cw.get("used_percentage")):
		top[1].append(f"ctx {percent(cw['used_percentage'])}")

	vcs = state.get("vcs")
	if dir_path and isinstance(vcs, dict) and vcs.get("type") == "git":
		name = branch(dir_path)
		if name:
			bottom[0].append(name)
	session_id = str(state.get("conversation_id") or state.get("session_id") or "")[:8]
	if session_id:
		bottom[1].append(session_id)
	quotas = {}
	quota = state.get("quota")
	if isinstance(quota, dict):
		for qid, bucket in quota.items():
			if not isinstance(bucket, dict):
				continue
			rem = bucket.get("remaining_fraction")
			if bucket.get("disabled") or not is_num(rem):
				continue
			if re.search(r"claude|anthropic|third|3p", qid, re.IGNORECASE):
				continue
			key = "ggl" if re.search(r"gemini|google", qid, re.IGNORECASE) else qid[:3].lower()
			quotas.setdefault(key, []).append(percent(max(0.0, (1 - rem) * 100 - 1e-9)))
	for key, vals in quotas.items():
		bottom[1].append(f"{key} {'/'.join(vals)}")

	total = state.get("terminal_width") or 0
	return line(top[0], top[1], total) + "\n" + line(bottom[0], bottom[1], total)


try:
	sys.stdout.buffer.write(render(json.loads(sys.stdin.buffer.read().decode("utf-8", "replace"))).encode("utf-8", "replace"))
	sys.stdout.buffer.flush()
except Exception:
	pass
