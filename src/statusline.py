# agy status line, two lines. Top: harness alert (if broken), model and effort, folder; right: subagents, cache hit, context.
# Bottom: git branch; right: session id, google quota.
import json
import math
import os
import re
import shlex
import subprocess
import sys

ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")
CTRL_RE = re.compile(r"[\x00-\x1f\x7f]")
INCLUDE_RE = re.compile(r"@\[[^\]]*\]\(([^)\n]+)\)")
SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_-]+\Z")
FRONTMATTER_RE = re.compile(r"\A---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|\Z)")
EFFORT = {"low": "lw", "medium": "md", "high": "hi", "xhigh": "xh", "max": "mx"}
MODEL_WORD = {"sonnet": "sonn", "haiku": "haik", "hydrogen": "hydr", "flash": "flsh"}
INTERPRETERS = {"python", "python3", "node", "sh", "bash", "zsh"}
COMPACT = 400000
RULE_BYTES_LIMIT = 24000
RULE_READ_CAP = 65536
RULES_BYTES_BUDGET = 80000
TAIL_BYTES = 524288
COMPACTION_MARKER = "Context was just compacted."


def dim(text):
	return f"\x1b[2m{text}\x1b[22m"


def red(text):
	return f"\x1b[1;31m{text}\x1b[22;39m"


def clean_name(name, max_len=16):
	clean = CTRL_RE.sub("", str(name))
	return (clean[:max_len - 3] + "...") if len(clean) > max_len else clean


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


def rule_dirs(dir_path):
	if not dir_path or not os.path.isdir(dir_path):
		return []
	cur = os.path.realpath(dir_path)
	ancestors = []
	probe = cur
	has_git = False
	while True:
		ancestors.append(probe)
		if os.path.exists(os.path.join(probe, ".git")):
			has_git = True
			break
		parent = os.path.dirname(probe)
		if parent == probe:
			break
		probe = parent
	return ancestors if has_git else [cur]


def expanded_rule_bytes(path, raw, text, inc_cache):
	size = len(raw)
	if b"@[" not in raw:
		return size
	base = os.path.dirname(path)
	for match in INCLUDE_RE.finditer(text):
		target = os.path.expanduser(match.group(1).strip())
		inc = target if os.path.isabs(target) else os.path.join(base, target)
		if not os.path.isfile(inc):
			continue
		inc_real = os.path.realpath(inc)
		inc_size = inc_cache.get(inc_real)
		if inc_size is None:
			try:
				inc_size = os.path.getsize(inc_real)
			except OSError:
				continue
			inc_cache[inc_real] = inc_size
		size += inc_size - len(match.group(0).encode("utf-8"))
		if size > RULE_BYTES_LIMIT:
			return size
	return size


def resolve_hook_target(cmd, base):
	try:
		tokens = shlex.split(cmd)
	except ValueError:
		return None, "hook cmd broken"
	if not tokens:
		return None, "hook cmd empty"
	idx = 0
	if os.path.basename(tokens[0]) == "env":
		idx = 1
		while idx < len(tokens) and (tokens[idx].startswith("-") or "=" in tokens[idx]):
			idx += 1
		if idx >= len(tokens):
			return None, "hook cmd empty"
	exe = tokens[idx]
	if "$" not in exe and "`" not in exe:
		exe_exp = os.path.expanduser(exe)
		if os.path.isabs(exe_exp) or "/" in exe_exp:
			exe_path = exe_exp if os.path.isabs(exe_exp) else os.path.join(base, exe_exp)
			if not os.path.isfile(exe_path):
				return None, f"{clean_name(os.path.basename(exe_path))} missing"
	if os.path.basename(exe).lower() not in INTERPRETERS:
		if "$" not in exe and "`" not in exe:
			exe_exp = os.path.expanduser(exe)
			if os.path.isabs(exe_exp) or "/" in exe_exp:
				return os.path.realpath(exe_exp if os.path.isabs(exe_exp) else os.path.join(base, exe_exp)), ""
		return None, ""
	for tok in tokens[idx + 1:]:
		if tok in ("-c", "-e", "-m"):
			return None, ""
		if tok.startswith("-"):
			continue
		if "$" in tok or "`" in tok or "://" in tok:
			return None, ""
		script = os.path.expanduser(tok)
		if not os.path.isabs(script):
			script = os.path.join(base, script)
		if not os.path.isfile(script):
			return None, f"{clean_name(os.path.basename(script))} missing"
		return os.path.realpath(script), ""
	return None, ""


def check_hooks_file(hooks_path, expected_reminder=None):
	try:
		with open(hooks_path, "r", encoding="utf-8") as f:
			hooks = json.load(f)
	except Exception:
		return "hooks.json broken"
	if not isinstance(hooks, dict):
		return "hooks.json broken"
	base = os.path.dirname(hooks_path)
	if expected_reminder is not None:
		rem = hooks.get("harness-mini-reminder")
		if not isinstance(rem, dict) or rem.get("enabled") is False:
			return "reminder hook off"
		pre = rem.get("PreInvocation")
		if not isinstance(pre, list) or not pre:
			return "reminder hook off"
		matched = False
		for handler in pre:
			if not isinstance(handler, dict):
				continue
			htype = handler.get("type")
			if htype is not None and htype != "command":
				continue
			cmd = handler.get("command")
			if not isinstance(cmd, str) or not cmd.strip():
				return "hook cmd empty"
			target, err = resolve_hook_target(cmd, base)
			if err:
				return err
			if target and target == expected_reminder:
				matched = True
		if not matched:
			return "reminder hook off"
	for spec in hooks.values():
		if not isinstance(spec, dict) or spec.get("enabled") is False:
			continue
		handlers = []
		for event in ("SessionStart", "PreInvocation", "PostInvocation", "Stop"):
			items = spec.get(event)
			if isinstance(items, list):
				handlers.extend(items)
		for event in ("PreToolUse", "PostToolUse"):
			groups = spec.get(event)
			if isinstance(groups, list):
				for group in groups:
					if isinstance(group, dict) and isinstance(group.get("hooks"), list):
						handlers.extend(group["hooks"])
		for handler in handlers:
			if not isinstance(handler, dict):
				continue
			htype = handler.get("type")
			if htype is not None and htype != "command":
				continue
			cmd = handler.get("command")
			if not isinstance(cmd, str) or not cmd.strip():
				return "hook cmd empty"
			_, err = resolve_hook_target(cmd, base)
			if err:
				return err
	return ""


def parse_jsonl(raw, drop_first=False, drop_last=False):
	lines = raw.decode("utf-8", "replace").split("\n")
	if drop_first and lines:
		lines = lines[1:]
	if drop_last and lines:
		lines = lines[:-1]
	steps = []
	for row in lines:
		if not row:
			continue
		try:
			step = json.loads(row)
		except Exception:
			continue
		if isinstance(step, dict):
			steps.append(step)
	return steps


def check_transcript(tpath, rem_marker):
	try:
		size = os.path.getsize(tpath)
		if size <= 0:
			return ""
		with open(tpath, "rb") as f:
			tail_offset = max(0, size - TAIL_BYTES)
			if tail_offset > 0:
				f.seek(tail_offset)
			tail_raw = f.read()
			tail_steps = parse_jsonl(tail_raw, drop_first=(tail_offset > 0))
			saw_owner = any(
				s.get("type") == "USER_INPUT" and s.get("source") == "USER_EXPLICIT"
				for s in tail_steps
			)
			if not saw_owner and tail_offset > 0:
				f.seek(0)
				head_raw = f.read(16384)
				head_steps = parse_jsonl(head_raw, drop_last=(len(head_raw) == 16384))
				saw_owner = any(
					s.get("type") == "USER_INPUT" and s.get("source") == "USER_EXPLICIT"
					for s in head_steps
				)
	except OSError:
		return ""
	if not saw_owner:
		return ""

	# Check the latest fresh-turn owner message (skip mid-turn send-immediately inputs).
	fresh_rem = None
	fresh_model = False
	prev = None
	for step in tail_steps:
		stype = step.get("type")
		if stype == "USER_INPUT" and step.get("source") == "USER_EXPLICIT":
			is_turn_start = (
				(prev is None and tail_offset == 0)
				or (prev is not None and prev.get("type") == "PLANNER_RESPONSE" and not prev.get("tool_calls"))
			)
			if is_turn_start:
				fresh_rem = False
				fresh_model = False
		elif fresh_rem is not None:
			if stype == "SYSTEM_MESSAGE":
				content = str(step.get("content") or "")
				if (rem_marker and rem_marker in content) or COMPACTION_MARKER in content:
					fresh_rem = True
			elif step.get("source") == "MODEL":
				fresh_model = True
		prev = step
	if fresh_rem is False and fresh_model:
		return "reminder skipped"

	if b'"CHECKPOINT"' in tail_raw:
		after_cp = None
		for step in tail_steps:
			if step.get("type") == "CHECKPOINT":
				after_cp = []
			elif after_cp is not None:
				after_cp.append(step)
		if after_cp is not None:
			saw_model = any(s.get("source") == "MODEL" for s in after_cp)
			saw_ctx = any(
				s.get("type") == "SYSTEM_MESSAGE" and COMPACTION_MARKER in str(s.get("content") or "")
				for s in after_cp
			)
			if saw_model and not saw_ctx:
				return "compact lost"
	return ""


def harness_alert(state, dir_path):
	try:
		gemini_dir = os.path.join(os.path.expanduser("~"), ".gemini")
		global_agents = os.path.join(gemini_dir, "AGENTS.md")
		try:
			ga_size = os.path.getsize(global_agents)
		except OSError:
			return "AGENTS.md missing"
		if ga_size <= 0:
			return "AGENTS.md missing"
		if ga_size > RULE_READ_CAP:
			return "AGENTS.md >24kb"
		try:
			with open(global_agents, "rb") as f:
				ga_raw = f.read(RULE_READ_CAP + 1)
		except OSError:
			return "AGENTS.md missing"
		if not ga_raw.strip():
			return "AGENTS.md missing"
		ga_text = ga_raw.decode("utf-8", "replace").strip()
		if "<owner_rules>" not in ga_text or not ga_text.endswith("</owner_rules>"):
			return "AGENTS.md cut"

		wdirs = rule_dirs(dir_path)
		candidates = []
		for d in [gemini_dir] + wdirs:
			candidates.append((os.path.join(d, "AGENTS.md"), True))
			candidates.append((os.path.join(d, "GEMINI.md"), True))
		for d in wdirs:
			for sub in (".agents", ".agent", "_agents", "_agent"):
				rdir = os.path.join(d, sub, "rules")
				if os.path.isdir(rdir):
					try:
						names = sorted(os.listdir(rdir))
					except OSError:
						names = []
					for name in names:
						if name.endswith(".md"):
							candidates.append((os.path.join(rdir, name), False))
		cfg_rules = os.path.join(gemini_dir, "config", "rules")
		if os.path.isdir(cfg_rules):
			try:
				names = sorted(os.listdir(cfg_rules))
			except OSError:
				names = []
			for name in names:
				if name.endswith(".md"):
					candidates.append((os.path.join(cfg_rules, name), False))

		seen = set()
		inc_cache = {}
		total_bytes = 0
		for rpath, standalone in candidates:
			if not os.path.isfile(rpath):
				continue
			real = os.path.realpath(rpath)
			if real in seen:
				continue
			seen.add(real)
			label = clean_name(os.path.basename(rpath))
			try:
				raw_size = os.path.getsize(real)
			except OSError:
				return f"{label} unreadable"
			if raw_size > RULE_READ_CAP:
				return f"{label} >24kb"
			try:
				with open(real, "rb") as f:
					raw = f.read(RULE_READ_CAP + 1)
			except OSError:
				return f"{label} unreadable"
			text = raw.decode("utf-8", "replace")
			bsize = expanded_rule_bytes(real, raw, text, inc_cache)
			if bsize > RULE_BYTES_LIMIT:
				return f"{label} >24kb"
			always_on = True
			if not standalone:
				fm = FRONTMATTER_RE.match(text)
				if fm:
					trig = re.search(r"^\s*trigger\s*:\s*([^\n#]+)", fm.group(1), re.MULTILINE)
					if trig and trig.group(1).strip().strip("\"'") != "always_on":
						always_on = False
			if always_on:
				total_bytes += bsize
		if total_bytes > RULES_BYTES_BUDGET:
			return "rules ~20k tok"

		rem_md = os.path.join(gemini_dir, "harness-mini", "reminder.md")
		try:
			with open(rem_md, "r", encoding="utf-8") as f:
				rem_text = f.read().strip()
		except OSError:
			return "reminder.md missing"
		except UnicodeDecodeError:
			return "reminder.md broken"
		if not rem_text:
			return "reminder.md missing"
		rem_marker = rem_text.splitlines()[0].strip()

		rem_py = os.path.join(gemini_dir, "harness-mini", "reminder.py")
		if not os.path.isfile(rem_py):
			return "reminder.py missing"
		expected_rem = os.path.realpath(rem_py)

		global_hooks = os.path.join(gemini_dir, "config", "hooks.json")
		if not os.path.isfile(global_hooks):
			return "hooks.json missing"
		err = check_hooks_file(global_hooks, expected_reminder=expected_rem)
		if err:
			return err
		for d in wdirs:
			for sub in (".agents", ".agent", "_agents", "_agent"):
				whooks = os.path.join(d, sub, "hooks.json")
				if os.path.isfile(whooks):
					err = check_hooks_file(whooks, expected_reminder=None)
					if err:
						return err

		conv_id = str(state.get("conversation_id") or state.get("session_id") or "")
		if conv_id and SAFE_ID_RE.match(conv_id):
			tpath = os.path.join(
				gemini_dir, "antigravity-cli", "brain", conv_id, ".system_generated", "logs", "transcript.jsonl"
			)
			if os.path.isfile(tpath):
				err = check_transcript(tpath, rem_marker)
				if err:
					return err
	except Exception:
		return ""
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

	workspace = state.get("workspace")
	dir_path = (workspace.get("current_dir") if isinstance(workspace, dict) else None) or state.get("cwd") or ""
	alert = harness_alert(state, dir_path)
	if alert:
		top[0].append(red(f"! {alert}"))
	model = state.get("model")
	if isinstance(model, dict):
		main = short_model(model)
		exec_model = state.get("execution_model") or model.get("execution_model")
		sub = short_model(exec_model) if exec_model else ""
		top[0].append(f"{main} > {sub}" if sub else main)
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
