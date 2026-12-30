"""Exercise Pi theme switching across dark and light presets via the Rex picker helper."""
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HELPER = ROOT / "config/themes/scripts/apply-picker-theme.sh"

DARK_PRESETS = ("catppuccin", "gruvbox", "opencode", "rose-pine", "tokyo-night")
LIGHT_PRESETS = ("catppuccin-latte", "gruvbox-light", "opencode-light", "rose-pine-dawn", "tokyo-night-day")


class PiThemeTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        home = Path(scratch.name)
        config = home / ".config"
        config.mkdir()
        (config / "themes").symlink_to(ROOT / "config/themes", target_is_directory=True)
        (config / "current-theme").symlink_to(config / "themes/catppuccin", target_is_directory=True)
        self.stage = config / "stage"
        self.stage.mkdir()
        (self.stage / "clients").touch()  # Do not call live Rex clients.
        opencode = config / "opencode"
        opencode.mkdir()
        (opencode / "cli.json").write_text('{"theme":{"name":"dotfiles-catppuccin"}}\n')
        agent = home / "pi-config"
        self.palette = agent / "themes/dotfiles-shared.json"
        real_home = Path.home()
        self.env = {
            **os.environ,
            "HOME": str(home),
            "XDG_CONFIG_HOME": str(config),
            "PI_CODING_AGENT_DIR": str(agent),
            "MISE_CONFIG_DIR": os.environ.get("MISE_CONFIG_DIR", str(real_home / ".config/mise")),
            "MISE_DATA_DIR": os.environ.get("MISE_DATA_DIR", str(real_home / ".local/share/mise")),
            "MISE_STATE_DIR": os.environ.get("MISE_STATE_DIR", str(real_home / ".local/state/mise")),
            "MISE_CACHE_DIR": os.environ.get("MISE_CACHE_DIR", str(real_home / ".cache/mise")),
        }

    def preview(self, name):
        subprocess.run(["/bin/bash", HELPER, "preview", self.stage, name],
                       env=self.env, check=True)
        palette = json.loads(self.palette.read_text())
        colors = palette["colors"]
        self.assertEqual(colors["toolPendingBg"], colors["userMessageBg"])
        self.assertEqual(colors["toolSuccessBg"], colors["toolPendingBg"])
        self.assertEqual(colors["toolErrorBg"], colors["toolPendingBg"])
        self.assertNotEqual(colors["customMessageBg"], colors["toolPendingBg"])
        return palette

    def test_picker_preview_and_restore_use_one_watched_filename(self):
        original = self.preview("catppuccin")
        self.assertEqual(original["name"], "dotfiles-shared")
        self.assertEqual(original["appearance"], "dark")
        for name in DARK_PRESETS[1:]:
            with self.subTest(name=name):
                preview = self.preview(name)
                self.assertEqual(preview["name"], original["name"])
                self.assertEqual(preview["appearance"], "dark")
                self.assertNotEqual(preview["colors"]["accent"], original["colors"]["accent"])
        for name in LIGHT_PRESETS:
            with self.subTest(name=name):
                preview = self.preview(name)
                self.assertEqual(preview["name"], original["name"])
                self.assertEqual(preview["appearance"], "light")
                self.assertNotEqual(preview["export"]["pageBg"], original["export"]["pageBg"])
        self.assertEqual(self.preview("catppuccin"), original)
        self.assertEqual(list(self.palette.parent.iterdir()), [self.palette])


if __name__ == "__main__":
    unittest.main()
