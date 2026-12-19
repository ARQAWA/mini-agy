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
            + r"(?:agy|omp)\b[^\n;|&]*--model(?:=|\s+)(?:\"[^\"\n]*hydrogen|'[^'\n]*hydrogen|[^\s\"']*hydrogen)",
            re.IGNORECASE | re.MULTILINE,
        ),
        "Blocked by global hook: Hydrogen models are forbidden; use Helium.",
    ),
)


def check_command(command: str) -> dict[str, str]:
    cleaned = HEREDOC_RE.sub(r"\3\n", command)
    for pattern, reason in RULES:
        if pattern.search(cleaned):
            return {"decision": "deny", "reason": reason}
    return {"decision": "allow"}


def main() -> int:
    try:
        payload = json.loads(sys.stdin.buffer.read().decode("utf-8", "replace"))
        tool_call = payload.get("toolCall") if isinstance(payload, dict) else None
        args = tool_call.get("args") if isinstance(tool_call, dict) else None
        command = args.get("CommandLine") if isinstance(args, dict) else ""
        if not isinstance(command, str) or not command:
            print(json.dumps({"decision": "allow"}))
            return 0
        print(json.dumps(check_command(command)))
    except Exception:
        print(json.dumps({"decision": "allow"}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
