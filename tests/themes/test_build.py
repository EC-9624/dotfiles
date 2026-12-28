"""Exercise palette.json -> per-app theme generation and --check drift detection."""
import json
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
THEMES = ROOT / "config/themes"
BUILD = THEMES / "scripts/build.py"


def rel_luminance(hex_color: str) -> float:
    channels = []
    for i in (1, 3, 5):
        v = int(hex_color[i : i + 2], 16) / 255.0
        channels.append(v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4)
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]


def contrast_ratio(a: str, b: str) -> float:
    la, lb = sorted((rel_luminance(a), rel_luminance(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


class ThemeBuildTest(unittest.TestCase):
    def test_checked_in_presets_are_up_to_date_and_readable(self):
        res = subprocess.run(
            [sys.executable, "-B", str(BUILD), "--check"],
            capture_output=True,
            text=True,
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        presets = sorted(p.parent for p in THEMES.glob("*/palette.json"))
        self.assertEqual(len(presets), 10)
        for preset in presets:
            with self.subTest(preset=preset.name):
                pal = json.loads((preset / "palette.json").read_text())
                ratio = contrast_ratio(pal["colors"]["fg"], pal["colors"]["bg"])
                self.assertGreaterEqual(ratio, 4.5, f"{preset.name} fg/bg contrast {ratio:.2f}")
                # OpenCode JSON declares the matching mode block.
                oc = json.loads((preset / "opencode.json").read_text())
                self.assertIn(pal["mode"], oc)
                # Yazi tmTheme is well-formed XML.
                ET.fromstring((preset / "yazi.tmTheme").read_text())

    def test_single_palette_file_generates_all_targets_and_detects_drift(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            preset = root / "kanagawa"
            preset.mkdir()
            palette = {
                "name": "Kanagawa",
                "mode": "dark",
                "colors": {
                    "bg": "#1f1f28",
                    "surface": "#2a2a37",
                    "overlay": "#363646",
                    "selection": "#2d4f67",
                    "border": "#54546d",
                    "muted": "#727169",
                    "subtle": "#9cabca",
                    "fg": "#dcd7ba",
                    "red": "#e82424",
                    "orange": "#ffa066",
                    "yellow": "#e6c384",
                    "green": "#98bb6c",
                    "cyan": "#7fb4ca",
                    "blue": "#7e9cd8",
                    "purple": "#957fb8",
                    "accent": "#d27e99",
                },
                "roles": {
                    "accent": "accent",
                    "interactive": "blue",
                    "error": "red",
                    "warning": "yellow",
                    "success": "green",
                    "info": "cyan",
                    "heading": "purple",
                    "comment": "muted",
                    "string": "green",
                    "number": "orange",
                    "variable": "fg",
                    "keyword": "purple",
                    "function": "blue",
                    "type": "cyan",
                    "operator": "yellow",
                    "punctuation": "subtle",
                },
            }
            (preset / "palette.json").write_text(json.dumps(palette, indent=2) + "\n")

            subprocess.run([sys.executable, "-B", str(BUILD), "--root", str(root)], check=True)
            subprocess.run([sys.executable, "-B", str(BUILD), "--check", "--root", str(root)], check=True)

            for name in (
                "opencode.json",
                "pi.json",
                "statusline.sh",
                "lazygit.yml",
                "yazi.tmTheme",
                "rex.theme",
                "rex/Kanagawa",
                "ghostty.conf",
            ):
                self.assertTrue((preset / name).is_file(), f"missing {name}")

            # Editing one palette color triggers --check failure until rebuilt.
            palette["colors"]["accent"] = "#ff9e3b"
            (preset / "palette.json").write_text(json.dumps(palette, indent=2) + "\n")
            drift = subprocess.run(
                [sys.executable, "-B", str(BUILD), "--check", "--root", str(root)],
                capture_output=True,
                text=True,
            )
            self.assertNotEqual(drift.returncode, 0)
            subprocess.run([sys.executable, "-B", str(BUILD), "--root", str(root)], check=True)
            subprocess.run([sys.executable, "-B", str(BUILD), "--check", "--root", str(root)], check=True)


if __name__ == "__main__":
    unittest.main()
