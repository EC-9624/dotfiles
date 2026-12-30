#!/usr/bin/env bash
# Exercise mise dotfiles deployment, key-level merges, Tera templates, seed-once defaults, and theme switches.
set -euo pipefail
cd "$(dirname "$0")/.."
scratch="$(mktemp -d "${TMPDIR:-/tmp}/dot-mise.XXXXXX")"
trap 'rm -rf -- "$scratch"' EXIT

# Put resolved mise tool bin dirs ahead of shims before isolating HOME/MISE_*.
if command -v mise >/dev/null 2>&1; then
  mise_bins="$(mise bin-paths 2>/dev/null | paste -sd: -)"
  [[ -n "$mise_bins" ]] && export PATH="$mise_bins:$PATH"
fi

export HOME="$scratch/home"
export XDG_CONFIG_HOME="$HOME/.config"
export XDG_DATA_HOME="$HOME/.local/share"
export XDG_STATE_HOME="$HOME/.local/state"
export XDG_CACHE_HOME="$HOME/.cache"
export MISE_CONFIG_DIR="$XDG_CONFIG_HOME/mise"
export MISE_DATA_DIR="$XDG_DATA_HOME/mise"
export MISE_STATE_DIR="$XDG_STATE_HOME/mise"
export MISE_CACHE_DIR="$XDG_CACHE_HOME/mise"
unset PI_CODING_AGENT_DIR

mkdir -p "$HOME/.local/bin" "$HOME/.codex" "$HOME/.claude" "$HOME/.pi/agent"
for cmd in rex tmux pgrep pkill; do
  ln -s /usr/bin/false "$HOME/.local/bin/$cmd"
done

# Pre-seed local runtime keys to prove merge=true preserves app-owned state.
printf 'local_only = "keep-me"\nmodel = "old-model"\n' > "$HOME/.codex/config.toml"
printf '{"localOnly":true,"theme":"light"}\n' > "$HOME/.claude/settings.json"
printf '{"deviceId":"local-device-123","theme":"old"}\n' > "$HOME/.pi/agent/settings.json"

./dot apply --yes

# Verify symlink-each links
[[ "$HOME/.zshrc" -ef home/.zshrc ]]
[[ "$HOME/.local/bin/dot" -ef bin/dot ]]
[[ "$HOME/.local/bin/agy-codemode" -ef bin/agy-codemode ]]
[[ "$HOME/.local/bin/mcp-headers" -ef bin/mcp-headers ]]
[[ "$HOME/.config/mise/config.toml" -ef config/mise/config.toml ]]
[[ "$HOME/.config/opencode/opencode.json" -ef config/opencode/opencode.json ]]
[[ "$HOME/.gemini/config/plugins/codemode/plugin.json" -ef agents/.gemini/config/plugins/codemode/plugin.json ]]
[[ "$HOME/.gemini/config/rules/codemode.md" -ef agents/.gemini/config/rules/codemode.md ]]
[[ "$HOME/.config/current-theme/opencode.json" -ef config/themes/tokyo-night/opencode.json ]]

# Verify rendered Tera template uses $HOME without hardcoded paths
jq -e --arg cmd "$HOME/.local/bin/agy-codemode" '.mcpServers.codemode_runtime.command == $cmd' \
  "$HOME/.gemini/config/plugins/codemode/mcp_config.json" >/dev/null
[[ ! -L "$HOME/.gemini/config/plugins/codemode/mcp_config.json" ]]

# Verify merge=true updated managed keys while preserving machine-local keys
grep -q 'local_only = "keep-me"' "$HOME/.codex/config.toml"
grep -q 'model = "gpt-6.3-astra"' "$HOME/.codex/config.toml"
grep -qF "[projects.\"$HOME/Code/dotfiles\"]" "$HOME/.codex/config.toml"
jq -e '.localOnly == true and .model == "opus"' "$HOME/.claude/settings.json" >/dev/null
jq -e '.deviceId == "local-device-123" and .theme == "dotfiles-shared"' "$HOME/.pi/agent/settings.json" >/dev/null
for merged in "$HOME/.codex/config.toml" "$HOME/.claude/settings.json" "$HOME/.pi/agent/settings.json"; do
  [[ -f "$merged" && ! -L "$merged" ]]
done

# Verify create_if_missing=true seeded regular writable files and preserves user edits across repeat apply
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
./dot apply --yes
jq -e '.theme.name == "dotfiles-rose-pine" and .theme.mode == "dark" and .animations == false' "$cli" >/dev/null
grep -q '# local preference' "$lg"
jq -e '.local == true' "$agy" >/dev/null
[[ "$HOME/.config/current-theme/opencode.json" -ef config/themes/rose-pine/opencode.json ]]
[[ ! -e config/opencode/themes && ! -e config/opencode/cli.json && ! -e config/lazygit/config.yml ]]
echo "ok: mise apply, merges, templates, writable defaults, theme switch and repeat apply"
