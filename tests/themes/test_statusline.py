"""Exercise shared statusline theming and the Antigravity title/Claude statusline."""
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HELPER = ROOT / "config/themes/scripts/apply-picker-theme.sh"
AGY_TITLE = ROOT / "agents/.gemini/antigravity-cli/title.sh"
CLAUDE_STATUSLINE = ROOT / "agents/.claude/statusline-command.sh"

ALL_PRESETS = (
    "catppuccin",
    "catppuccin-latte",
    "gruvbox",
    "gruvbox-light",
    "opencode",
    "opencode-light",
    "rose-pine",
    "rose-pine-dawn",
    "tokyo-night",
    "tokyo-night-day",
)


class StatuslineThemeTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.home = Path(scratch.name)
        self.config = self.home / ".config"
        self.config.mkdir()
        (self.config / "themes").symlink_to(ROOT / "config/themes", target_is_directory=True)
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
        real_home = Path.home()
        self.env = {
            **os.environ,
            "HOME": str(self.home),
            "XDG_CONFIG_HOME": str(self.config),
            "PI_CODING_AGENT_DIR": str(self.home / "pi-config"),
            "MISE_CONFIG_DIR": os.environ.get("MISE_CONFIG_DIR", str(real_home / ".config/mise")),
            "MISE_DATA_DIR": os.environ.get("MISE_DATA_DIR", str(real_home / ".local/share/mise")),
            "MISE_STATE_DIR": os.environ.get("MISE_STATE_DIR", str(real_home / ".local/state/mise")),
            "MISE_CACHE_DIR": os.environ.get("MISE_CACHE_DIR", str(real_home / ".cache/mise")),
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
        for name in ALL_PRESETS:
            with self.subTest(name=name):
                content = self.preview(name)
                self.assertIn("THEME_SURFACE_BG=$'\\033[48;2;", content)
                self.assertIn("THEME_HEADING=$'\\033[38;2;", content)
                seen[name] = content
        self.assertEqual(len(set(seen.values())), len(ALL_PRESETS))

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
