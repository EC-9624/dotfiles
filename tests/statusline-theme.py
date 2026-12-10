"""Exercise shared statusline theming and Antigravity/Claude scripts."""
import json
import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HELPER = ROOT / "home/.config/rex/apply-picker-theme.sh"
AGY_STATUSLINE = ROOT / "home/.gemini/antigravity-cli/statusline.sh"
AGY_TITLE = ROOT / "home/.gemini/antigravity-cli/title.sh"
CLAUDE_STATUSLINE = ROOT / "home/.claude/statusline-command.sh"
ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")


def strip_ansi(text):
    return ANSI_RE.sub("", text)


class StatuslineThemeTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.home = Path(scratch.name)
        self.config = self.home / ".config"
        self.config.mkdir()
        (self.config / "themes").symlink_to(ROOT / "home/.config/themes", target_is_directory=True)
        (self.config / "current-theme").symlink_to(
            self.config / "themes/catppuccin", target_is_directory=True
        )
        self.stage = self.config / "stage"
        self.stage.mkdir()
        (self.stage / "clients").touch()
        opencode = self.config / "opencode"
        opencode.mkdir()
        (opencode / "cli.json").write_text('{"theme":{"name":"dotfiles-catppuccin"}}\n')
        self.palette = self.config / "statusline-theme.sh"
        self.env = {
            **os.environ,
            "HOME": str(self.home),
            "XDG_CONFIG_HOME": str(self.config),
            "PI_CODING_AGENT_DIR": str(self.home / "pi-config"),
        }

    def preview(self, name):
        subprocess.run(
            ["/bin/bash", HELPER, "preview", self.stage, name],
            env=self.env,
            check=True,
        )
        return self.palette.read_text()

    def test_all_presets_generate_distinct_statusline_palettes(self):
        seen = {}
        for name in ("catppuccin", "gruvbox", "opencode", "rose-pine", "tokyo-night"):
            with self.subTest(name=name):
                content = self.preview(name)
                self.assertIn("THEME_SURFACE_BG=$'\\033[48;2;", content)
                self.assertIn("THEME_HEADING=$'\\033[38;2;", content)
                seen[name] = content
        self.assertEqual(len(set(seen.values())), 5)

    def test_agy_statusline_wide_and_narrow_layouts(self):
        self.preview("tokyo-night")
        payload = {
            "cwd": str(ROOT),
            "model": {"display_name": "Gemini 4 Neon (High)", "effort": "high"},
            "context_window": {"used_percentage": 42.4, "remaining_percentage": 57.6},
            "agent_state": "working",
            "cycle_mode": "auto",
            "sandbox": {"enabled": True},
            "subagents": [{"name": "a", "role": "research", "status": "running"}],
            "task_count": 2,
            "artifact_count": 1,
            "terminal_width": 140,
        }
        wide = subprocess.run(
            ["zsh", str(AGY_STATUSLINE)],
            input=json.dumps(payload),
            text=True,
            capture_output=True,
            env=self.env,
            check=True,
        )
        lines = wide.stdout.rstrip("\n").splitlines()
        self.assertEqual(len(lines), 1)
        plain = strip_ansi(lines[0])
        self.assertIn("✦", plain)
        self.assertIn("Gemini 4 Neon (High)", plain)
        self.assertNotIn("(High) (high)", plain)
        self.assertIn("42%", plain)
        self.assertIn("auto", plain)
        self.assertIn("◈1", plain)
        self.assertIn("⚙2", plain)
        self.assertEqual(len(plain), 140)

        payload["terminal_width"] = 55
        narrow = subprocess.run(
            ["zsh", str(AGY_STATUSLINE)],
            input=json.dumps(payload),
            text=True,
            capture_output=True,
            env=self.env,
            check=True,
        )
        self.assertEqual(len(narrow.stdout.rstrip("\n").splitlines()), 2)

    def test_agy_title_outputs_single_plain_line(self):
        payload = {
            "cwd": str(ROOT),
            "agent_state": "working",
            "conversation_title": "Customizing agy theme and statusline",
        }
        res = subprocess.run(
            ["zsh", str(AGY_TITLE)],
            input=json.dumps(payload),
            text=True,
            capture_output=True,
            env=self.env,
            check=True,
        )
        out = res.stdout.rstrip("\n")
        self.assertNotIn("\x1b", out)
        self.assertEqual(len(out.splitlines()), 1)
        self.assertTrue(out.startswith("✦ dotfiles · "))

    def test_claude_statusline_uses_generated_theme(self):
        self.preview("gruvbox")
        payload = {
            "cwd": str(ROOT),
            "model": {"display_name": "Claude Opus"},
            "context_window": {"remaining_percentage": 80},
        }
        res = subprocess.run(
            ["zsh", str(CLAUDE_STATUSLINE)],
            input=json.dumps(payload),
            text=True,
            capture_output=True,
            env=self.env,
            check=True,
        )
        # Gruvbox heading color (#83a598 -> 131;165;152) should appear in output.
        self.assertIn("\x1b[38;2;131;165;152mClaude Opus", res.stdout)


if __name__ == "__main__":
    unittest.main()
