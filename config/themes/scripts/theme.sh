#!/usr/bin/env bash
set -euo pipefail
scripts="$(cd "$(dirname "$0")" && pwd)"
source "$scripts/common.sh"

fail() {
  printf 'theme: %s\n' "$1" >&2
  exit 1
}

list_themes() {
  local file dir name
  for file in "$themes"/*/opencode.json; do
    [[ -f "$file" ]] || continue
    dir="${file%/*}"
    name="${dir##*/}"
    if [[ "$name" =~ ^[a-z0-9][a-z0-9-]*$ ]]; then
      printf '%s\n' "$name"
    fi
  done
}

set_theme() (
  local name="$1" dir="$themes/$1" stage new_theme=false
  [[ "$name" =~ ^[a-z0-9][a-z0-9-]*$ ]] || fail "invalid name: $name"
  [[ -f "$dir/opencode.json" ]] || fail "unknown preset: $name"
  jq -e 'type == "object"' "$dir/opencode.json" >/dev/null || fail "invalid $dir/opencode.json"
  [[ ! -e "$selection" || -L "$selection" ]] || fail "expected a symlink at $selection"
  if [[ ! -f "$oc/themes/dotfiles-$name.json" ]]; then
    new_theme=true
  fi

  stage="$(mktemp -d "${selection}.XXXXXX")"
  trap 'rm -rf -- "$stage"' EXIT
  stage_live_selection "$dir" "$oc/cli.json" "$stage"
  if [[ -f "$dir/lazygit.yml" ]]; then
    stage_lazygit_selection "$dir/lazygit.yml" "$lg" "$stage/lazygit.yml"
  fi
  prepare_theme_session "$stage" "$themes" "$oc"
  ensure_rex_palette "$dir" "$stage" || true
  if [[ -f "$stage/lazygit.yml" ]]; then
    /bin/mv -f "$stage/lazygit.yml" "$lg"
  fi
  activate_live_theme "$dir" "$oc/cli.json" "$stage"
  refresh_theme_tools
  echo "theme: $name"
  if [[ "$new_theme" == true ]]; then
    echo "OpenCode: reopen TUIs that were open before the named themes were installed"
  fi
  echo "reopen Yazi or lazygit for app-specific colors; reload Ghostty with Cmd+Shift+, if used"
)

ensure_theme() {
  local preset
  if [[ ! -e "$selection" ]]; then
    set_theme tokyo-night
    return
  fi
  [[ -L "$selection" ]] || fail "expected a symlink at $selection"
  preset="$(basename "$(readlink "$selection")")"
  if [[ ! -f "$oc/cli.json" || ! -f "$lg" || ! -f "$oc/themes/dotfiles-$preset.json" ]] \
    || jq -e '.theme.name == null or .theme.name == "current"' "$oc/cli.json" >/dev/null \
    || ! yq -e '.gui.theme != null' "$lg" >/dev/null; then
    set_theme "$preset"
  else
    install_opencode_themes "$themes" "$oc/themes"
    apply_pi_theme "$themes/$preset"
    apply_statusline_theme "$themes/$preset"
  fi
}

case "${1:-}" in
  list) [[ $# == 1 ]] || fail "list takes no arguments"; list_themes ;;
  pick) [[ $# == 1 ]] || fail "pick takes no arguments"; exec "$scripts/picker.py" ;;
  build) shift; exec python3 -B "$scripts/build.py" "$@" ;;
  --ensure) [[ $# == 1 ]] || fail "--ensure takes no arguments"; ensure_theme ;;
  "") fail "expected <name>, list, pick or build" ;;
  *) [[ $# == 1 ]] || fail "expected <name>, list, pick or build"; set_theme "$1" ;;
esac
