#!/usr/bin/env python3
"""Generate per-app theme files from each preset's palette.json.

Usage:
  build.py [--check] [--root <themes-dir>]
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

HEX_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
PRESET_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")

COLOR_KEYS = (
    "bg",
    "surface",
    "overlay",
    "selection",
    "border",
    "muted",
    "subtle",
    "fg",
    "red",
    "orange",
    "yellow",
    "green",
    "cyan",
    "blue",
    "purple",
    "accent",
)

ROLE_KEYS = (
    "accent",
    "interactive",
    "error",
    "warning",
    "success",
    "info",
    "heading",
    "comment",
    "string",
    "number",
    "variable",
    "keyword",
    "function",
    "type",
    "operator",
    "punctuation",
)

BASE_HUES = ("red", "orange", "yellow", "green", "cyan", "blue", "purple")
NEOVIM_PLUGINS = frozenset({"rose-pine", "catppuccin", "tokyonight", "gruvbox"})

# TextMate/Syntect rules matching Neovim's syntax categories.
TM_RULES = (
    ("syntax.comment", "comment, punctuation.definition.comment", "comment", "italic"),
    ("syntax.string", "string, constant.character, punctuation.definition.string", "string", ""),
    ("syntax.number", "constant, constant.numeric, constant.language", "number", ""),
    ("syntax.variable", "variable, support.variable, entity.other.attribute-name, entity.name.namespace", "variable", ""),
    ("syntax.keyword", "keyword, storage", "keyword", ""),
    ("syntax.function", "entity.name.function, support.function, variable.function", "function", ""),
    ("syntax.type", "entity.name.type, entity.name.class, entity.name.tag, support.type, support.class", "type", ""),
    ("syntax.operator", "keyword.operator", "operator", ""),
    ("syntax.punctuation", "punctuation", "punctuation", ""),
    ("markdown.heading", "markup.heading", "heading", "bold"),
    ("markdown.strong", "markup.bold", "strong", "bold"),
    ("markdown.emphasis", "markup.italic", "emphasis", "italic"),
    ("markdown.code", "markup.raw.inline", "code", ""),
    ("markdown.codeBlock", "markup.raw.block", "fg", ""),
    ("markdown.link", "markup.underline.link", "interactive", "underline"),
    ("markdown.linkText", "string.other.link.title, string.other.link.description", "link_text", ""),
    ("markdown.blockQuote", "markup.quote", "comment", "italic"),
    ("markdown.listItem", "markup.list.unnumbered", "interactive", ""),
    ("markdown.listEnumeration", "markup.list.numbered", "link_text", ""),
    ("text.feedback.error.base", "invalid", "error", ""),
    ("diff.text.added", "markup.inserted", "diff_added", ""),
    ("diff.text.removed", "markup.deleted", "diff_removed", ""),
)


def parse_hex(value: str) -> tuple[int, int, int]:
    return int(value[1:3], 16), int(value[3:5], 16), int(value[5:7], 16)


def format_hex(r: int, g: int, b: int) -> str:
    return f"#{r:02x}{g:02x}{b:02x}"


def mix(a: str, b: str, t: float) -> str:
    ar, ag, ab = parse_hex(a)
    br, bg, bb = parse_hex(b)
    return format_hex(
        round(ar + (br - ar) * t),
        round(ag + (bg - ag) * t),
        round(ab + (bb - ab) * t),
    )


def ansi_rgb(hex_color: str) -> str:
    r, g, b = parse_hex(hex_color)
    return f"{r};{g};{b}"


def xml_escape(text: str) -> str:
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def require_hex(value: Any, label: str) -> str:
    if not isinstance(value, str) or not HEX_RE.match(value):
        raise ValueError(f"{label}: expected #rrggbb hex color, got {value!r}")
    return value.lower()


def resolve_ref(value: Any, colors: dict[str, str], label: str) -> str:
    if isinstance(value, str) and value in colors:
        return colors[value]
    return require_hex(value, label)


def load_palette(preset_dir: Path) -> dict[str, Any]:
    path = preset_dir / "palette.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"{path}: expected JSON object")

    name = data.get("name")
    if not isinstance(name, str) or not name.strip() or "/" in name or "\n" in name:
        raise ValueError(f"{path}: invalid theme display name: {name!r}")

    mode = data.get("mode")
    if mode not in ("dark", "light"):
        raise ValueError(f"{path}: mode must be 'dark' or 'light', got {mode!r}")

    transparent = data.get("transparent", True)
    if not isinstance(transparent, bool):
        raise ValueError(f"{path}: transparent must be boolean")

    neovim = data.get("neovim")
    if neovim is not None:
        if not isinstance(neovim, dict) or neovim.get("plugin") not in NEOVIM_PLUGINS:
            raise ValueError(f"{path}: invalid neovim config: {neovim!r}")

    raw_colors = data.get("colors")
    if not isinstance(raw_colors, dict):
        raise ValueError(f"{path}: missing colors object")
    colors = {k: require_hex(raw_colors.get(k), f"{path}: colors.{k}") for k in COLOR_KEYS}

    raw_roles = data.get("roles")
    if not isinstance(raw_roles, dict):
        raise ValueError(f"{path}: missing roles object")
    roles = {k: resolve_ref(raw_roles.get(k), colors, f"{path}: roles.{k}") for k in ROLE_KEYS}

    raw_diff = data.get("diff") or {}
    if not isinstance(raw_diff, dict):
        raise ValueError(f"{path}: diff must be an object")
    diff_added = resolve_ref(raw_diff.get("added", roles["success"]), colors, f"{path}: diff.added")
    diff_removed = resolve_ref(raw_diff.get("removed", roles["error"]), colors, f"{path}: diff.removed")
    diff_bg_added = (
        resolve_ref(raw_diff["bg_added"], colors, f"{path}: diff.bg_added")
        if "bg_added" in raw_diff
        else mix(colors["bg"], diff_added, 0.16)
    )
    diff_bg_removed = (
        resolve_ref(raw_diff["bg_removed"], colors, f"{path}: diff.bg_removed")
        if "bg_removed" in raw_diff
        else mix(colors["bg"], diff_removed, 0.16)
    )

    raw_ansi = data.get("ansi") or {}
    if not isinstance(raw_ansi, dict):
        raise ValueError(f"{path}: ansi must be an object")

    bright_target = "#ffffff" if mode == "dark" else "#000000"
    default_ansi = {
        "0": colors["overlay"],
        "1": colors["red"],
        "2": colors["green"],
        "3": colors["yellow"],
        "4": colors["blue"],
        "5": colors["purple"],
        "6": colors["cyan"],
        "7": colors["fg"],
        "8": colors["muted"],
        "9": mix(colors["red"], bright_target, 0.12),
        "10": mix(colors["green"], bright_target, 0.12),
        "11": mix(colors["yellow"], bright_target, 0.12),
        "12": mix(colors["blue"], bright_target, 0.12),
        "13": mix(colors["purple"], bright_target, 0.12),
        "14": mix(colors["cyan"], bright_target, 0.12),
        "15": colors["fg"],
        "cursor": colors["fg"],
        "cursor_text": colors["bg"],
        "selection_bg": colors["selection"],
        "selection_fg": colors["fg"],
    }
    ansi = {
        k: resolve_ref(raw_ansi[k], colors, f"{path}: ansi.{k}") if k in raw_ansi else v
        for k, v in default_ansi.items()
    }

    return {
        "slug": preset_dir.name,
        "name": name,
        "mode": mode,
        "transparent": transparent,
        "colors": colors,
        "roles": roles,
        "diff": {
            "added": diff_added,
            "removed": diff_removed,
            "bg_added": diff_bg_added,
            "bg_removed": diff_bg_removed,
        },
        "ansi": ansi,
        "markdown": {
            "strong": roles["error"] if roles["error"] != roles["warning"] else roles["warning"],
            "emphasis": roles["warning"],
            "code": roles["string"],
            "link_text": roles["accent"],
        },
    }


def hue_scale(color: str, mode: str) -> dict[str, str]:
    if mode == "dark":
        return {
            "100": mix(color, "#ffffff", 0.35),
            "200": color,
            "300": mix(color, "#000000", 0.15),
            "400": mix(color, "#000000", 0.30),
            "500": mix(color, "#000000", 0.45),
            "600": mix(color, "#000000", 0.60),
            "700": mix(color, "#000000", 0.72),
            "800": mix(color, "#000000", 0.84),
            "900": mix(color, "#000000", 0.92),
        }
    return {
        "100": mix(color, "#000000", 0.20),
        "200": color,
        "300": mix(color, "#ffffff", 0.16),
        "400": mix(color, "#ffffff", 0.30),
        "500": mix(color, "#ffffff", 0.45),
        "600": mix(color, "#ffffff", 0.60),
        "700": mix(color, "#ffffff", 0.74),
        "800": mix(color, "#ffffff", 0.86),
        "900": mix(color, "#ffffff", 0.94),
    }


def neutral_scale(colors: dict[str, str], mode: str) -> dict[str, str]:
    if mode == "dark":
        return {
            "100": mix(colors["fg"], "#ffffff", 0.55),
            "200": colors["fg"],
            "300": colors["subtle"],
            "400": colors["muted"],
            "500": colors["selection"],
            "600": colors["overlay"],
            "700": colors["surface"],
            "800": colors["bg"],
            "900": mix(colors["bg"], "#000000", 0.35),
        }
    return {
        "100": mix(colors["fg"], "#000000", 0.35),
        "200": colors["fg"],
        "300": colors["subtle"],
        "400": colors["muted"],
        "500": colors["selection"],
        "600": colors["overlay"],
        "700": colors["surface"],
        "800": colors["bg"],
        "900": mix(colors["bg"], "#ffffff", 0.35),
    }


def render_opencode(p: dict[str, Any]) -> str:
    c, r, d, md = p["colors"], p["roles"], p["diff"], p["markdown"]
    mode = p["mode"]

    hues: dict[str, Any] = {"gray": neutral_scale(c, mode)}
    for name in BASE_HUES:
        hues[name] = hue_scale(c[name], mode)

    def hue_alias(target_hex: str, fallback_key: str) -> str:
        for name in BASE_HUES:
            if c[name] == target_hex:
                return f"$hue.{name}"
        hues[fallback_key] = hue_scale(target_hex, mode)
        return f"$hue.{fallback_key}"

    hues["accent"] = hue_alias(r["accent"], "primary")
    hues["interactive"] = hue_alias(r["interactive"], "link")
    hues["neutral"] = "$hue.gray"

    bg_base = "transparent" if p["transparent"] else c["bg"]
    theme = {
        "$schema": "https://opencode.ai/theme.json",
        "base": {
            "categorical": ["purple", "red", "cyan", "orange"],
            "text": {
                "base": "$hue.neutral.200",
                "muted": "$hue.neutral.400",
                "action": {
                    "primary": {
                        "base": "$text.base",
                        "$disabled": "$hue.neutral.400",
                        "$focused": "$hue.neutral.800",
                        "$selected": "$hue.interactive.200",
                    },
                    "secondary": {
                        "base": "$text.muted",
                        "$hovered": "$text.base",
                    },
                    "destructive": {
                        "base": "$hue.neutral.800",
                        "$disabled": "$hue.neutral.400",
                    },
                },
                "formfield": {
                    "base": "$hue.neutral.200",
                    "$hovered": "$hue.interactive.200",
                    "$focused": "$hue.interactive.200",
                    "$pressed": "$hue.interactive.200",
                    "$disabled": "$hue.neutral.400",
                    "$selected": "$hue.interactive.200",
                },
                "feedback": {
                    "error": {"base": r["error"]},
                    "warning": {"base": r["warning"]},
                    "success": {"base": r["success"]},
                    "info": {"base": r["info"]},
                },
            },
            "background": {
                "base": bg_base,
                "raised": {
                    "base": "$hue.neutral.700",
                    "high": "$hue.neutral.600",
                    "max": "$hue.neutral.500",
                },
                "action": {
                    "primary": {
                        "base": "transparent",
                        "$hovered": "$hue.neutral.700",
                        "$focused": "$hue.interactive.200",
                        "$selected": "transparent",
                    },
                    "secondary": {"base": "transparent"},
                    "destructive": {"base": r["error"]},
                },
                "formfield": {"base": "$background.base"},
                "feedback": {
                    "error": {"base": "$background.base"},
                    "warning": {"base": "$background.base"},
                    "success": {"base": "$background.base"},
                    "info": {"base": "$background.base"},
                },
            },
            "border": {"base": c["border"]},
            "scrollbar": {"base": "$hue.interactive.200"},
            "diff": {
                "text": {
                    "added": d["added"],
                    "removed": d["removed"],
                    "context": "$hue.neutral.400",
                    "hunkHeader": r["heading"],
                },
                "background": {
                    "added": d["bg_added"],
                    "removed": d["bg_removed"],
                    "context": "$hue.neutral.700",
                },
                "highlight": {
                    "added": d["added"],
                    "removed": d["removed"],
                },
                "lineNumber": {
                    "text": c["subtle"],
                    "background": {
                        "added": d["bg_added"],
                        "removed": d["bg_removed"],
                    },
                },
            },
            "syntax": {
                "comment": r["comment"],
                "keyword": r["keyword"],
                "function": r["function"],
                "variable": r["variable"],
                "string": r["string"],
                "number": r["number"],
                "type": r["type"],
                "operator": r["operator"],
                "punctuation": r["punctuation"],
            },
            "markdown": {
                "text": "$hue.neutral.200",
                "heading": r["heading"],
                "link": r["interactive"],
                "linkText": md["link_text"],
                "code": md["code"],
                "blockQuote": r["comment"],
                "emphasis": md["emphasis"],
                "strong": md["strong"],
                "horizontalRule": c["border"],
                "listItem": r["interactive"],
                "listEnumeration": md["link_text"],
                "image": r["interactive"],
                "imageText": md["link_text"],
                "codeBlock": "$hue.neutral.200",
            },
            "@dialog": {
                "background": {
                    "base": "$background.raised.base",
                    "action": {
                        "primary": {"$hovered": "$background.raised.high"},
                    },
                }
            },
        },
        mode: {"hue": hues},
    }
    return json.dumps(theme, indent=2) + "\n"


def render_pi(p: dict[str, Any]) -> str:
    c, r, d, md = p["colors"], p["roles"], p["diff"], p["markdown"]
    pi = {
        "$schema": "https://pi.dev/schemas/theme.schema.json",
        "name": "dotfiles-shared",
        "appearance": p["mode"],
        "colors": {
            "accent": r["accent"],
            "border": c["border"],
            "borderAccent": r["interactive"],
            "borderMuted": c["selection"],
            "success": r["success"],
            "error": r["error"],
            "warning": r["warning"],
            "muted": c["muted"],
            "dim": c["muted"],
            "text": c["fg"],
            "thinkingText": c["muted"],
            "scrollbarTrack": c["border"],
            "scrollbarThumb": r["interactive"],
            "selectedBg": c["selection"],
            "userMessageBg": c["surface"],
            "userMessageText": c["fg"],
            "customMessageBg": c["overlay"],
            "customMessageText": c["fg"],
            "customMessageLabel": r["accent"],
            "toolPendingBg": c["surface"],
            "toolSuccessBg": c["surface"],
            "toolErrorBg": c["surface"],
            "toolTitle": c["fg"],
            "toolOutput": c["fg"],
            "mdHeading": r["heading"],
            "mdLink": r["interactive"],
            "mdLinkUrl": md["link_text"],
            "mdCode": md["code"],
            "mdCodeBlock": c["fg"],
            "mdCodeBlockBorder": c["border"],
            "mdQuote": r["comment"],
            "mdQuoteBorder": c["border"],
            "mdHr": c["border"],
            "mdListBullet": r["interactive"],
            "toolDiffAdded": d["added"],
            "toolDiffRemoved": d["removed"],
            "toolDiffContext": c["muted"],
            "syntaxComment": r["comment"],
            "syntaxKeyword": r["keyword"],
            "syntaxFunction": r["function"],
            "syntaxVariable": r["variable"],
            "syntaxString": r["string"],
            "syntaxNumber": r["number"],
            "syntaxType": r["type"],
            "syntaxOperator": r["operator"],
            "syntaxPunctuation": r["punctuation"],
            "thinkingOff": c["border"],
            "thinkingMinimal": c["muted"],
            "thinkingLow": md["link_text"],
            "thinkingMedium": r["interactive"],
            "thinkingHigh": r["heading"],
            "thinkingXhigh": md["strong"],
            "bashMode": r["warning"],
        },
        "export": {
            "pageBg": c["bg"],
            "cardBg": c["surface"],
            "infoBg": c["overlay"],
        },
    }
    return json.dumps(pi, indent=2) + "\n"


def render_statusline(p: dict[str, Any]) -> str:
    c, r = p["colors"], p["roles"]
    fg = lambda hex_color: f"\\033[38;2;{ansi_rgb(hex_color)}m"
    bg = lambda hex_color: f"\\033[48;2;{ansi_rgb(hex_color)}m"
    lines = [
        "# Generated from palette.json by scripts/build.py.",
        f"THEME_TEXT=$'{fg(c['fg'])}'",
        f"THEME_MUTED=$'{fg(c['muted'])}'",
        f"THEME_BORDER=$'{fg(c['border'])}'",
        f"THEME_SURFACE_BG=$'{bg(c['surface'])}'",
        f"THEME_SURFACE_HIGH_BG=$'{bg(c['overlay'])}'",
        f"THEME_ACCENT=$'{fg(r['accent'])}'",
        f"THEME_INTERACTIVE=$'{fg(r['interactive'])}'",
        f"THEME_INFO=$'{fg(r['info'])}'",
        f"THEME_SUCCESS=$'{fg(r['success'])}'",
        f"THEME_WARNING=$'{fg(r['warning'])}'",
        f"THEME_ERROR=$'{fg(r['error'])}'",
        f"THEME_HEADING=$'{fg(r['heading'])}'",
        f"THEME_TYPE=$'{fg(r['type'])}'",
    ]
    return "\n".join(lines) + "\n"


def render_lazygit(p: dict[str, Any]) -> str:
    c, r = p["colors"], p["roles"]
    lines = [
        "# Generated from palette.json by scripts/build.py.",
        "activeBorderColor:",
        f'  - "{r["interactive"]}"',
        "  - bold",
        "inactiveBorderColor:",
        f'  - "{c["muted"]}"',
        "searchingActiveBorderColor:",
        f'  - "{r["warning"]}"',
        "  - bold",
        "optionsTextColor:",
        f'  - "{r["heading"]}"',
        "selectedLineBgColor:",
        f'  - "{c["surface"]}"',
        "selectedRangeBgColor:",
        f'  - "{c["overlay"]}"',
        "cherryPickedCommitBgColor:",
        f'  - "{r["interactive"]}"',
        "cherryPickedCommitFgColor:",
        f'  - "{c["bg"]}"',
        "unstagedChangesColor:",
        f'  - "{r["error"]}"',
        "defaultFgColor:",
        f'  - "{c["fg"]}"',
    ]
    return "\n".join(lines) + "\n"


def render_yazi(p: dict[str, Any]) -> str:
    c, r, d, md = p["colors"], p["roles"], p["diff"], p["markdown"]
    lookup = {
        **r,
        "fg": c["fg"],
        "strong": md["strong"],
        "emphasis": md["emphasis"],
        "code": md["code"],
        "link_text": md["link_text"],
        "diff_added": d["added"],
        "diff_removed": d["removed"],
    }
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        "<!-- Generated from palette.json by scripts/build.py. -->",
        '<plist version="1.0">',
        "<dict>",
        f"\t<key>name</key><string>{xml_escape(p['name'])}</string>",
        "\t<key>settings</key>",
        "\t<array>",
        "\t\t<dict><key>settings</key><dict>",
        f"\t\t\t<key>background</key><string>{c['bg']}</string>",
        f"\t\t\t<key>foreground</key><string>{c['fg']}</string>",
        f"\t\t\t<key>caret</key><string>{c['fg']}</string>",
        f"\t\t\t<key>selection</key><string>{c['overlay']}</string>",
        "\t\t</dict></dict>",
    ]
    for label, scope, key, style in TM_RULES:
        lines.extend(
            [
                "\t\t<dict>",
                f"\t\t\t<key>name</key><string>{label}</string>",
                f"\t\t\t<key>scope</key><string>{xml_escape(scope)}</string>",
                "\t\t\t<key>settings</key><dict>",
                f"\t\t\t\t<key>foreground</key><string>{lookup[key]}</string>",
                f"\t\t\t\t<key>fontStyle</key><string>{style}</string>",
                "\t\t\t</dict>",
                "\t\t</dict>",
            ]
        )
    lines.extend(["\t</array>", "</dict>", "</plist>"])
    return "\n".join(lines) + "\n"


def render_rex_palette(p: dict[str, Any]) -> str:
    c, a = p["colors"], p["ansi"]
    lines = [f"palette = {i}={a[str(i)]}" for i in range(16)]
    lines.extend(
        [
            f"background = {c['bg']}",
            f"foreground = {c['fg']}",
            f"cursor-color = {a['cursor']}",
            f"cursor-text = {a['cursor_text']}",
            f"selection-background = {a['selection_bg']}",
            f"selection-foreground = {a['selection_fg']}",
        ]
    )
    return "\n".join(lines) + "\n"


def build_preset(preset_dir: Path, *, check: bool) -> list[str]:
    p = load_palette(preset_dir)
    rex_name = p["name"]
    outputs: dict[Path, str] = {
        preset_dir / "opencode.json": render_opencode(p),
        preset_dir / "pi.json": render_pi(p),
        preset_dir / "statusline.sh": render_statusline(p),
        preset_dir / "lazygit.yml": render_lazygit(p),
        preset_dir / "yazi.tmTheme": render_yazi(p),
        preset_dir / "rex.theme": f"{rex_name}\n",
        preset_dir / "rex" / rex_name: render_rex_palette(p),
        preset_dir / "ghostty.conf": f"config-file = rex/{rex_name}\n",
    }

    stale: list[str] = []
    rex_dir = preset_dir / "rex"
    if rex_dir.is_dir():
        for entry in sorted(rex_dir.iterdir()):
            if entry.name != rex_name:
                if check:
                    stale.append(f"unexpected file: {entry}")
                else:
                    entry.unlink()

    for target, content in outputs.items():
        current = target.read_text(encoding="utf-8") if target.is_file() else None
        if current == content:
            continue
        if check:
            stale.append(str(target))
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(content, encoding="utf-8")
    return stale


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build shared theme artifacts from palette.json.")
    parser.add_argument("--check", action="store_true", help="Verify generated files are up to date.")
    parser.add_argument(
        "--root",
        type=Path,
        default=Path(__file__).resolve().parents[1],
        help="Path to the themes directory.",
    )
    args = parser.parse_args(argv)

    presets = sorted(
        d
        for d in args.root.iterdir()
        if d.is_dir() and PRESET_RE.fullmatch(d.name) and (d / "palette.json").is_file()
    )
    if not presets:
        print(f"build: no palette.json presets found in {args.root}", file=sys.stderr)
        return 1

    stale: list[str] = []
    for preset_dir in presets:
        issues = build_preset(preset_dir, check=args.check)
        if issues:
            stale.extend(issues)
        else:
            verb = "verified" if args.check else "built"
            print(f"{verb}: {preset_dir.name}")

    if stale:
        for item in stale:
            print(f"stale: {item}", file=sys.stderr)
        print("Run ./dot theme build to regenerate theme files.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
