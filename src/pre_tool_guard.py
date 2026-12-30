#!/usr/bin/env python3
"""Global PreToolUse guard for unambiguous CLI footguns."""

from __future__ import annotations

import json
import re
import sys

HEREDOC_RE = re.compile(
    r"<<-?\s*(['\"]?)([A-Za-z_][A-Za-z0-9_]*)\1([^\n]*)\n(?:.*?\n)??[ \t]*\2[ \t]*(?:\n|$)",
    re.DOTALL,
)
CMD_START = (
    r"(?:^|[;&|(\n])[ \t]*"
    r"(?:(?:command|env)\s+(?:-[^\s]+\s+)*)?"
    r"(?:[A-Za-z_][A-Za-z0-9_]*=(?:\"[^\"]*\"|'[^']*'|\S+)\s+)*"
    r"(?:\S+/)?"
)
FORBIDDEN_MODEL_RE = re.compile(r"hydrogen|carbon", re.IGNORECASE)
RULES: tuple[tuple[re.Pattern[str], str], ...] = (
    (
        re.compile(
            CMD_START
            + r"git\s+(?:-C\s+(?:\"[^\"]*\"|'[^']*'|\S+)\s+)?add\b[^\n;|&]*(?:\s-A\b|\s--all\b)",
            re.MULTILINE,
        ),
        "Blocked by global hook: git add -A/--all is forbidden; stage explicit paths.",
    ),
    (
        re.compile(
            CMD_START + r"(?:agy|omp)\b[^\n;|&]*\s--print-timeout\b",
            re.MULTILINE,
        ),
        "Blocked by global hook: --print-timeout is forbidden on agent runs.",
    ),
    (
        re.compile(
            CMD_START
            + r"(?:agy|omp)\b[^\n;|&]*--model(?:=|\s+)(?:\"[^\"\n]*(?:hydrogen|carbon)|'[^'\n]*(?:hydrogen|carbon)|[^\s\"']*(?:hydrogen|carbon))",
            re.IGNORECASE | re.MULTILINE,
        ),
        "Blocked by global hook: Hydrogen and Carbon models are forbidden; use Helium or Neon.",
    ),
)


def check_command(command: str) -> dict[str, str]:
    cleaned = HEREDOC_RE.sub(r"\3\n", command)
    for pattern, reason in RULES:
        if pattern.search(cleaned):
            return {"decision": "deny", "reason": reason}
    return {"decision": "allow"}


def check_tool_call(tool_name: str, args: dict[str, object]) -> dict[str, str]:
    if tool_name == "run_command":
        command = args.get("CommandLine")
        if isinstance(command, str) and command:
            return check_command(command)
        return {"decision": "allow"}
    if tool_name == "invoke_subagent":
        type_name = str(args.get("TypeName") or "").strip().lower()
        if type_name == "browser":
            return {
                "decision": "deny",
                "reason": "Blocked by global hook: built-in browser subagent is forbidden; use OMP browser relay.",
            }
        if FORBIDDEN_MODEL_RE.search(str(args.get("Model") or "")):
            return {
                "decision": "deny",
                "reason": "Blocked by global hook: Hydrogen and Carbon models are forbidden; use Helium or Neon.",
            }
        return {"decision": "allow"}
    if tool_name == "swarm":
        if FORBIDDEN_MODEL_RE.search(str(args.get("model") or "")):
            return {
                "decision": "deny",
                "reason": "Blocked by global hook: Hydrogen and Carbon models are forbidden; use Helium or Neon.",
            }
        return {"decision": "allow"}
    if tool_name.startswith("browser_") or "chrome-devtools" in tool_name.lower():
        return {
            "decision": "deny",
            "reason": "Blocked by global hook: built-in browser tools are forbidden; use OMP browser relay.",
        }
    return {"decision": "allow"}


def main() -> int:
    try:
        payload = json.loads(sys.stdin.buffer.read().decode("utf-8", "replace"))
        tool_call = payload.get("toolCall") if isinstance(payload, dict) else None
        tool_name = str(tool_call.get("name") or "") if isinstance(tool_call, dict) else ""
        raw_args = tool_call.get("args") if isinstance(tool_call, dict) else None
        args = raw_args if isinstance(raw_args, dict) else {}
        print(json.dumps(check_tool_call(tool_name, args)))
    except Exception:
        print(json.dumps({"decision": "allow"}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
