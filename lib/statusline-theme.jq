# Translate shared dark OpenCode tokens into sourceable 24-bit ANSI shell vars
# for CLI status lines (Antigravity CLI, Claude Code).
def lookup($palette; $path; $refs):
  if ($path | length) == 0 then .
  else .[$path[0]] as $value
    | if ($value | type) == "string" and ($value | startswith("$")) then
        if $refs == 0 then error("too many theme token references: \($value)")
        else $palette | lookup($palette; ($value[1:] | split(".")) + $path[1:]; $refs - 1) end
      else $value | lookup($palette; $path[1:]; $refs) end
  end;

def color($palette; $token):
  ($palette | lookup($palette; $token | split("."); 16))
  | if type == "string" and test("^#([a-fA-F0-9]{3}|[a-fA-F0-9]{6})$") then .
    else error("invalid color at \($token): \(.)") end;

def hex_byte:
  ascii_downcase
  | explode
  | map(if . >= 48 and . <= 57 then . - 48 else . - 87 end)
  | .[0] * 16 + .[1];

def expand_hex:
  .[1:]
  | if length == 3 then
      .[0:1] + .[0:1] + .[1:2] + .[1:2] + .[2:3] + .[2:3]
    else . end;

def rgb:
  expand_hex
  | "\(.[0:2] | hex_byte);\(.[2:4] | hex_byte);\(.[4:6] | hex_byte)";

def fg($palette; $token):
  "\\033[38;2;\(color($palette; $token) | rgb)m";

def bg($palette; $token):
  "\\033[48;2;\(color($palette; $token) | rgb)m";

(.base * .dark) as $p
| [
    "# Generated from OpenCode theme tokens by lib/statusline-theme.jq.",
    "THEME_TEXT=$'\(fg($p; "text.base"))'",
    "THEME_MUTED=$'\(fg($p; "text.muted"))'",
    "THEME_BORDER=$'\(fg($p; "border.base"))'",
    "THEME_SURFACE_BG=$'\(bg($p; "background.raised.base"))'",
    "THEME_SURFACE_HIGH_BG=$'\(bg($p; "background.raised.high"))'",
    "THEME_ACCENT=$'\(fg($p; "hue.accent.200"))'",
    "THEME_INTERACTIVE=$'\(fg($p; "hue.interactive.200"))'",
    "THEME_INFO=$'\(fg($p; "text.feedback.info.base"))'",
    "THEME_SUCCESS=$'\(fg($p; "text.feedback.success.base"))'",
    "THEME_WARNING=$'\(fg($p; "text.feedback.warning.base"))'",
    "THEME_ERROR=$'\(fg($p; "text.feedback.error.base"))'",
    "THEME_HEADING=$'\(fg($p; "markdown.heading"))'",
    "THEME_TYPE=$'\(fg($p; "syntax.type"))'"
  ]
| join("\n")
