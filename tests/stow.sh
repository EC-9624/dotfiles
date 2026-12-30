#!/usr/bin/env bash
# Exercise deployment and theme changes without contacting desktop apps.
set -euo pipefail
cd "$(dirname "$0")/.."
scratch="$(mktemp -d "${TMPDIR:-/tmp}/dot-stow.XXXXXX")"
trap 'rm -rf -- "$scratch"' EXIT
export HOME="$scratch/home"
unset XDG_CONFIG_HOME PI_CODING_AGENT_DIR
mkdir -p "$HOME/.local/bin"
for cmd in rex tmux pgrep pkill; do
  ln -s /usr/bin/false "$HOME/.local/bin/$cmd"
done

./dot stow
[[ "$HOME/.zshrc" -ef home/.zshrc ]]
[[ "$HOME/.claude/settings.json" -ef agents/.claude/settings.json ]]
[[ "$HOME/.local/bin/dot" -ef bin/dot ]]
[[ "$HOME/.local/bin/agy-codemode" -ef bin/agy-codemode ]]
[[ "$HOME/.local/bin/mcp-headers" -ef bin/mcp-headers ]]
[[ "$HOME/.gemini/config/plugins/codemode/plugin.json" -ef agents/.gemini/config/plugins/codemode/plugin.json ]]
[[ "$HOME/.gemini/config/rules/codemode.md" -ef agents/.gemini/config/rules/codemode.md ]]
[[ "$HOME/.config/opencode/opencode.json" -ef config/opencode/opencode.json ]]
[[ "$HOME/.config/current-theme" -ef config/themes/tokyo-night ]]

cli="$HOME/.config/opencode/cli.json"
lg="$HOME/.config/lazygit/config.yml"
agy="$HOME/.gemini/antigravity-cli/settings.json"
for file in "$cli" "$lg" "$agy"; do
  [[ -f "$file" && ! -L "$file" && ! -L "${file%/*}" ]]
done

printf '{"theme":{"mode":"dark"},"animations":false}\n' > "$cli"
printf '\n# local preference\n' >> "$lg"
printf '{"local":true}\n' > "$agy"
./dot theme rose-pine
./dot stow
jq -e '.theme.name == "dotfiles-rose-pine" and .theme.mode == "dark" and .animations == false' "$cli" >/dev/null
grep -q '# local preference' "$lg"
jq -e '.local == true' "$agy" >/dev/null
[[ "$HOME/.config/current-theme" -ef config/themes/rose-pine ]]
[[ ! -e config/opencode/themes && ! -e config/opencode/cli.json && ! -e config/lazygit/config.yml ]]
echo "ok: links, writable defaults, theme switch and repeat Stow"
