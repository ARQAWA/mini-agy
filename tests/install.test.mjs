import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.dirname(TESTS_DIR);
const INSTALL_JS = path.join(REPO_ROOT, "install.js");

test("install.js installs managed files, preserves local settings, and deletes retired files", (t) => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "hm-install-test-"));
  t.after(() => fs.rmSync(tmpHome, { recursive: true, force: true }));

  const geminiDir = path.join(tmpHome, ".gemini");
  const settingsPath = path.join(geminiDir, "antigravity-cli", "settings.json");
  const retiredBlind = path.join(geminiDir, "config", "skills", "blindreview", "SKILL.md");
  const retiredGate = path.join(geminiDir, "config", "skills", "rqw-gate", "SKILL.md");

  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(
    settingsPath,
    JSON.stringify(
      {
        model: "my-local-model",
        orchestrator: "my-local-orch",
        trustedWorkspaces: ["/work/alpha"],
        colorScheme: "light",
      },
      null,
      2
    )
  );
  fs.mkdirSync(path.dirname(retiredBlind), { recursive: true });
  fs.writeFileSync(retiredBlind, "old blindreview\n");
  fs.mkdirSync(path.dirname(retiredGate), { recursive: true });
  fs.writeFileSync(retiredGate, "old rqw-gate\n");

  execFileSync(process.execPath, [INSTALL_JS], {
    env: { ...process.env, HOME: tmpHome },
    stdio: "pipe",
  });

  // Managed files installed with exact repo contents.
  for (const [src, dst] of [
    ["src/AGENTS.md", "AGENTS.md"],
    ["src/reminder.py", "harness-mini/reminder.py"],
    ["src/talk.py", "harness-mini/talk.py"],
    ["src/skills/dev-manifest/SKILL.md", "config/skills/dev-manifest/SKILL.md"],
    ["src/skills/tribunal/SKILL.md", "config/skills/tribunal/SKILL.md"],
  ]) {
    assert.deepEqual(
      fs.readFileSync(path.join(geminiDir, dst)),
      fs.readFileSync(path.join(REPO_ROOT, src)),
      dst
    );
  }

  // Local machine keys preserved; managed keys applied.
  const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  assert.equal(settings.model, "my-local-model");
  assert.equal(settings.orchestrator, "my-local-orch");
  assert.deepEqual(settings.trustedWorkspaces, ["/work/alpha"]);
  assert.equal(settings.colorScheme, "dark");
  assert.equal("enableTerminalSandbox" in settings, false);
  assert.ok(
    settings.statusLine.command.includes(`${geminiDir.replace(/\\/g, "/")}/harness-mini/statusline.py`)
  );

  // Retired files removed cleanly.
  assert.equal(fs.existsSync(retiredBlind), false);
  assert.equal(fs.existsSync(retiredGate), false);
});
