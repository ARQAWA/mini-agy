import json
import os
import subprocess
import sys
import tempfile
import unittest

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(REPO_ROOT, "src")
REMINDER_PY = os.path.join(SRC_DIR, "reminder.py")
GUARD_PY = os.path.join(SRC_DIR, "pre_tool_guard.py")
STATUSLINE_PY = os.path.join(SRC_DIR, "statusline.py")
TALK_PY = os.path.join(SRC_DIR, "talk.py")
HOOKS_JSON = os.path.join(SRC_DIR, "hooks.json")

REM_MARKER = "## Communication"
COMPACT_MARKER = "Context was just compacted."


def run_py(script, args=None, stdin_text="", env_overrides=None, strip_env=()):
    env = dict(os.environ)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    for key in strip_env:
        env.pop(key, None)
    if env_overrides:
        env.update(env_overrides)
    cmd = [sys.executable, "-B", script] + list(args or [])
    return subprocess.run(
        cmd,
        input=stdin_text,
        text=True,
        encoding="utf-8",
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=env,
        check=False,
    )


def write_jsonl(path, steps):
    with open(path, "w", encoding="utf-8") as f:
        for step in steps:
            f.write(json.dumps(step) + "\n")


class HarnessRulesTest(unittest.TestCase):
    def test_reminder_headless_skips_and_unset_or_zero_emits(self):
        payload = json.dumps({"lastUserInput": "hello", "invocationNum": 0})

        res_headless = run_py(
            REMINDER_PY,
            stdin_text=payload,
            env_overrides={"HARNESS_MINI_HEADLESS": "1"},
        )
        self.assertEqual(res_headless.returncode, 0)
        self.assertEqual(res_headless.stdout, "{}")

        for label, overrides, strip in (
            ("unset", None, ("HARNESS_MINI_HEADLESS",)),
            ("zero", {"HARNESS_MINI_HEADLESS": "0"}, ()),
        ):
            res = run_py(
                REMINDER_PY,
                stdin_text=payload,
                env_overrides=overrides,
                strip_env=strip,
            )
            self.assertEqual(res.returncode, 0, label)
            data = json.loads(res.stdout)
            self.assertIn("injectSteps", data, label)
            msg = data["injectSteps"][0]["systemMessage"]["systemMessage"]
            self.assertIn(REM_MARKER, msg, label)

    def test_reminder_midturn_user_explicit_once_and_silent_after_markers(self):
        base = [
            {
                "step_index": 0,
                "type": "USER_INPUT",
                "source": "USER_EXPLICIT",
                "content": "<USER_REQUEST>first</USER_REQUEST>",
            },
            {
                "step_index": 1,
                "type": "SYSTEM_MESSAGE",
                "source": "SYSTEM_SDK",
                "content": REM_MARKER + "\nrules",
            },
            {"step_index": 2, "type": "PLANNER_RESPONSE", "content": "working"},
            {
                "step_index": 3,
                "type": "USER_INPUT",
                "source": "USER_EXPLICIT",
                "content": "<USER_REQUEST>send-immediately update</USER_REQUEST>",
            },
        ]
        with tempfile.TemporaryDirectory() as tmp:
            tpath = os.path.join(tmp, "transcript.jsonl")
            payload = json.dumps(
                {
                    "lastUserInput": "send-immediately update",
                    "invocationNum": 2,
                    "transcriptPath": tpath,
                }
            )

            write_jsonl(tpath, base)
            res_need = run_py(
                REMINDER_PY,
                stdin_text=payload,
                strip_env=("HARNESS_MINI_HEADLESS",),
            )
            self.assertEqual(res_need.returncode, 0)
            data = json.loads(res_need.stdout)
            self.assertIn("injectSteps", data)
            msg = data["injectSteps"][0]["systemMessage"]["systemMessage"]
            self.assertIn(REM_MARKER, msg)

            write_jsonl(
                tpath,
                base
                + [
                    {
                        "step_index": 4,
                        "type": "SYSTEM_MESSAGE",
                        "source": "SYSTEM_SDK",
                        "content": REM_MARKER + "\nrules",
                    }
                ],
            )
            res_rem = run_py(
                REMINDER_PY,
                stdin_text=payload,
                strip_env=("HARNESS_MINI_HEADLESS",),
            )
            self.assertEqual(res_rem.stdout, "{}")

            write_jsonl(
                tpath,
                base
                + [
                    {
                        "step_index": 4,
                        "type": "SYSTEM_MESSAGE",
                        "source": "SYSTEM_SDK",
                        "content": COMPACT_MARKER + "\nrestored",
                    }
                ],
            )
            res_cmp = run_py(
                REMINDER_PY,
                stdin_text=payload,
                strip_env=("HARNESS_MINI_HEADLESS",),
            )
            self.assertEqual(res_cmp.stdout, "{}")

    def test_reminder_checkpoint_restores_pre_turns_plan_and_truncation_warning(self):
        with tempfile.TemporaryDirectory() as tmp:
            tpath = os.path.join(tmp, "transcript.jsonl")
            full_path = os.path.join(tmp, "transcript_full.jsonl")
            art_dir = os.path.join(tmp, "artifacts")
            os.makedirs(art_dir)
            plan_path = os.path.join(art_dir, "PLAN.md")
            with open(plan_path, "w", encoding="utf-8") as f:
                f.write("# plan\n")

            steps = [
                {
                    "step_index": 0,
                    "type": "USER_INPUT",
                    "source": "USER_EXPLICIT",
                    "content": "<USER_REQUEST>pre owner alpha</USER_REQUEST>",
                },
                {
                    "step_index": 1,
                    "type": "PLANNER_RESPONSE",
                    "content": "pre agent beta",
                },
                {"step_index": 2, "type": "CHECKPOINT", "content": "summary"},
                {
                    "step_index": 3,
                    "type": "USER_INPUT",
                    "source": "USER_EXPLICIT",
                    "content": "<USER_REQUEST>post owner gamma</USER_REQUEST>",
                },
                {
                    "step_index": 4,
                    "type": "PLANNER_RESPONSE",
                    "content": "post agent delta",
                },
            ]
            write_jsonl(tpath, steps)
            write_jsonl(full_path, steps)
            payload = json.dumps(
                {
                    "lastUserInput": "post owner gamma",
                    "invocationNum": 0,
                    "transcriptPath": tpath,
                    "artifactDirectoryPath": art_dir,
                    "conversationId": "conv-cp",
                }
            )
            res = run_py(
                REMINDER_PY,
                stdin_text=payload,
                strip_env=("HARNESS_MINI_HEADLESS",),
            )
            self.assertEqual(res.returncode, 0)
            body = json.loads(res.stdout)["injectSteps"][0]["systemMessage"]["systemMessage"]
            owner_pos = body.find("<owner>\npre owner alpha\n</owner>")
            agent_pos = body.find("<agent>\npre agent beta\n</agent>")
            self.assertNotEqual(owner_pos, -1)
            self.assertNotEqual(agent_pos, -1)
            self.assertLess(owner_pos, agent_pos)
            self.assertNotIn("post owner gamma", body)
            self.assertNotIn("post agent delta", body)
            self.assertIn(plan_path, body)
            self.assertNotIn("This record is incomplete.", body)

            # Exceed MESSAGE_LIMIT (20000) so whole=False triggers recovery warning.
            long_steps = [
                {
                    "step_index": 0,
                    "type": "USER_INPUT",
                    "source": "USER_EXPLICIT",
                    "content": "<USER_REQUEST>" + ("a" * 21000) + "</USER_REQUEST>",
                },
                {
                    "step_index": 1,
                    "type": "PLANNER_RESPONSE",
                    "content": "pre agent beta",
                },
                {"step_index": 2, "type": "CHECKPOINT", "content": "summary"},
            ]
            write_jsonl(tpath, long_steps)
            write_jsonl(full_path, long_steps)
            res_trunc = run_py(
                REMINDER_PY,
                stdin_text=payload,
                strip_env=("HARNESS_MINI_HEADLESS",),
            )
            self.assertEqual(res_trunc.returncode, 0)
            trunc_body = json.loads(res_trunc.stdout)["injectSteps"][0]["systemMessage"][
                "systemMessage"
            ]
            self.assertIn("This record is incomplete.", trunc_body)

    def test_pre_tool_guard_denies_forbidden_and_allows_safe_calls(self):
        denied_cases = [
            ("git add -A", "run_command", {"CommandLine": "git add -A"}),
            ("print-timeout", "run_command", {"CommandLine": "agy -p hi --print-timeout 30"}),
            ("cmd hydrogen", "run_command", {"CommandLine": "agy --model hydrogen -p hi"}),
            ("cmd carbon", "run_command", {"CommandLine": "omp --model=carbon-high -p hi"}),
            (
                "subagent browser",
                "invoke_subagent",
                {"TypeName": "Browser", "Model": "Gemini Helium (High)"},
            ),
            (
                "subagent carbon",
                "invoke_subagent",
                {"TypeName": "self", "Model": "Gemini Carbon (High)"},
            ),
            (
                "subagent hydrogen",
                "invoke_subagent",
                {"TypeName": "self", "Model": "Gemini Hydrogen (High)"},
            ),
            ("browser tool", "browser_click", {}),
            ("chrome devtools", "mcp__chrome-devtools__click", {}),
            ("swarm carbon", "swarm", {"action": "add", "model": "gemini-4-carbon-high"}),
            ("swarm hydrogen", "swarm", {"action": "model", "model": "gemini-4-hydrogen-low"}),
        ]
        allowed_cases = [
            (
                "heredoc ignored",
                "run_command",
                {
                    "CommandLine": "cat <<'EOF'\ngit add -A\nagy --model carbon --print-timeout 10\nEOF"
                },
            ),
            ("explicit git add", "run_command", {"CommandLine": "git add src/reminder.py"}),
            (
                "subagent helium",
                "invoke_subagent",
                {"TypeName": "self", "Model": "Gemini Helium (High)"},
            ),
            ("swarm neon", "swarm", {"action": "add", "model": "gemini-4-neon-high"}),
            ("read_file", "read_file", {"Path": "/tmp/example"}),
        ]

        for label, tool_name, args in denied_cases:
            res = run_py(
                GUARD_PY,
                stdin_text=json.dumps({"toolCall": {"name": tool_name, "args": args}}),
            )
            self.assertEqual(res.returncode, 0, label)
            self.assertEqual(json.loads(res.stdout).get("decision"), "deny", label)

        for label, tool_name, args in allowed_cases:
            res = run_py(
                GUARD_PY,
                stdin_text=json.dumps({"toolCall": {"name": tool_name, "args": args}}),
            )
            self.assertEqual(res.returncode, 0, label)
            self.assertEqual(json.loads(res.stdout).get("decision"), "allow", label)

    def test_statusline_alerts_on_skipped_reminder_and_broken_safety_hook(self):
        with open(HOOKS_JSON, "r", encoding="utf-8") as f:
            valid_hooks = f.read()

        with tempfile.TemporaryDirectory() as home:
            gemini = os.path.join(home, ".gemini")
            hm = os.path.join(gemini, "harness-mini")
            cfg = os.path.join(gemini, "config")
            logs = os.path.join(
                gemini, "antigravity-cli", "brain", "conv-1", ".system_generated", "logs"
            )
            os.makedirs(hm)
            os.makedirs(cfg)
            os.makedirs(logs)

            with open(os.path.join(gemini, "AGENTS.md"), "w", encoding="utf-8") as f:
                f.write("<owner_rules>\nrule\n</owner_rules>\n")
            with open(os.path.join(hm, "reminder.md"), "w", encoding="utf-8") as f:
                f.write(REM_MARKER + "\nrules\n")
            with open(os.path.join(hm, "reminder.py"), "w", encoding="utf-8") as f:
                f.write("")
            with open(os.path.join(hm, "pre_tool_guard.py"), "w", encoding="utf-8") as f:
                f.write("")

            hooks_path = os.path.join(cfg, "hooks.json")
            tpath = os.path.join(logs, "transcript.jsonl")
            state = json.dumps({"conversation_id": "conv-1"})

            with open(hooks_path, "w", encoding="utf-8") as f:
                f.write(valid_hooks)

            base = [
                {
                    "step_index": 0,
                    "type": "USER_INPUT",
                    "source": "USER_EXPLICIT",
                    "content": "first",
                },
                {
                    "step_index": 1,
                    "type": "SYSTEM_MESSAGE",
                    "source": "SYSTEM_SDK",
                    "content": REM_MARKER + "\nrules",
                },
                {"step_index": 2, "type": "PLANNER_RESPONSE", "content": "working"},
                {
                    "step_index": 3,
                    "type": "USER_INPUT",
                    "source": "USER_EXPLICIT",
                    "content": "send-immediately",
                },
            ]

            for label, marker in (
                ("rem_marker", REM_MARKER + "\nrules"),
                ("compaction_marker", COMPACT_MARKER + "\nrestored"),
            ):
                write_jsonl(
                    tpath,
                    base
                    + [
                        {
                            "step_index": 4,
                            "type": "SYSTEM_MESSAGE",
                            "source": "SYSTEM_SDK",
                            "content": marker,
                        },
                        {"step_index": 5, "type": "PLANNER_RESPONSE", "content": "ok"},
                    ],
                )
                res_ok = run_py(STATUSLINE_PY, stdin_text=state, env_overrides={"HOME": home})
                self.assertEqual(res_ok.returncode, 0, label)
                self.assertNotIn("! reminder skipped", res_ok.stdout, label)
                self.assertNotIn("! safety hook off", res_ok.stdout, label)

            write_jsonl(tpath, base + [{"step_index": 4, "type": "PLANNER_RESPONSE", "content": "oops"}])
            res_skip = run_py(STATUSLINE_PY, stdin_text=state, env_overrides={"HOME": home})
            self.assertIn("! reminder skipped", res_skip.stdout)

            # Healthy transcript, broken hooks.json (missing run_command matcher group).
            write_jsonl(
                tpath,
                base
                + [
                    {
                        "step_index": 4,
                        "type": "SYSTEM_MESSAGE",
                        "source": "SYSTEM_SDK",
                        "content": REM_MARKER + "\nrules",
                    },
                    {"step_index": 5, "type": "PLANNER_RESPONSE", "content": "ok"},
                ],
            )
            broken_hooks = json.loads(valid_hooks)
            broken_hooks["harness-cli-safety"]["PreToolUse"] = [
                g
                for g in broken_hooks["harness-cli-safety"]["PreToolUse"]
                if g.get("matcher") != "run_command"
            ]
            with open(hooks_path, "w", encoding="utf-8") as f:
                json.dump(broken_hooks, f)
            res_hook = run_py(STATUSLINE_PY, stdin_text=state, env_overrides={"HOME": home})
            self.assertIn("! safety hook off", res_hook.stdout)

    def test_talk_order_emits_full_prev_agent_reply_and_exits_one_when_missing(self):
        with tempfile.TemporaryDirectory() as tmp:
            tpath = os.path.join(tmp, "transcript_full.jsonl")
            write_jsonl(
                tpath,
                [
                    {
                        "step_index": 0,
                        "type": "USER_INPUT",
                        "source": "USER_EXPLICIT",
                        "content": "<USER_REQUEST>first task</USER_REQUEST>",
                    },
                    {
                        "step_index": 1,
                        "type": "PLANNER_RESPONSE",
                        "content": "full previous reply line 1\nfull previous reply line 2",
                    },
                    {
                        "step_index": 2,
                        "type": "USER_INPUT",
                        "source": "USER_EXPLICIT",
                        "content": "<USER_REQUEST>Second   Order\nWith Spaces</USER_REQUEST>",
                    },
                    {
                        "step_index": 3,
                        "type": "PLANNER_RESPONSE",
                        "content": "later reply",
                    },
                ],
            )
            res_ok = run_py(
                TALK_PY,
                args=[tpath, "--mode", "order", "--from", "second order with spaces"],
            )
            self.assertEqual(res_ok.returncode, 0)
            self.assertIn(
                "(prev agent #1):\nfull previous reply line 1\nfull previous reply line 2\n",
                res_ok.stdout,
            )
            self.assertIn("#2 | owner:\nSecond   Order\nWith Spaces", res_ok.stdout)
            self.assertNotIn("first task", res_ok.stdout)

            res_miss = run_py(
                TALK_PY,
                args=[tpath, "--mode", "order", "--from", "nonexistent phrase"],
            )
            self.assertEqual(res_miss.returncode, 1)


if __name__ == "__main__":
    unittest.main()
