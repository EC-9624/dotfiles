#!/usr/bin/env zsh
# Claude Code status line — live-themed from dotfiles OpenCode tokens.

# Fallback palette (Rose Pine) used if statusline-theme.sh hasn't been generated yet.
THEME_TEXT=$'\033[38;2;224;222;244m'
THEME_MUTED=$'\033[38;2;110;106;134m'
THEME_BORDER=$'\033[38;2;64;61;82m'
THEME_SURFACE_BG=$'\033[48;2;31;29;46m'
THEME_SURFACE_HIGH_BG=$'\033[48;2;38;35;58m'
THEME_ACCENT=$'\033[38;2;235;188;186m'
THEME_INTERACTIVE=$'\033[38;2;156;207;216m'
THEME_INFO=$'\033[38;2;156;207;216m'
THEME_SUCCESS=$'\033[38;2;49;116;143m'
THEME_WARNING=$'\033[38;2;246;193;119m'
THEME_ERROR=$'\033[38;2;235;111;146m'
THEME_HEADING=$'\033[38;2;196;167;231m'
THEME_TYPE=$'\033[38;2;156;207;216m'

theme_file="${XDG_CONFIG_HOME:-${HOME}/.config}/statusline-theme.sh"
if [[ -r "$theme_file" ]]; then
  source "$theme_file"
fi

reset=$'\033[0m'
bold=$'\033[1m'

foam="$THEME_INFO"
gold="$THEME_WARNING"
surface_bg="$THEME_SURFACE_BG"
subtle="$THEME_MUTED"
rose="$THEME_ACCENT"
foam_fg="$THEME_INFO"
love="$THEME_ERROR"
pine="$THEME_SUCCESS"
iris="$THEME_HEADING"
muted="$THEME_MUTED"

input="$(cat)"
cwd="" model="" remaining="" vim_mode=""
if [[ -n "$input" ]] && command -v jq >/dev/null 2>&1; then
  {
    IFS= read -r cwd
    IFS= read -r model
    IFS= read -r remaining
    IFS= read -r vim_mode
  } < <(printf '%s' "$input" | jq -r '
    def clean: tostring | gsub("[\r\n]+"; " ");
    (.cwd // .workspace.current_dir // "" | clean),
    (.model.display_name // "" | clean),
    (if .context_window.remaining_percentage != null then (.context_window.remaining_percentage | clean) else "" end),
    (.vim.mode // "" | clean)
  ' 2>/dev/null)
fi

# --- directory ---
dir_display="${cwd/#$HOME/~}"
printf '%s[ %s ]%s' "$foam" "$dir_display" "$reset"

# --- git info (run from cwd) ---
if [[ -n "$cwd" ]] && git -C "$cwd" --no-optional-locks rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git_remote="$(git -C "$cwd" --no-optional-locks config --get remote.origin.url 2>/dev/null)"
  if [[ "$git_remote" == *github* ]]; then
    remote_sym=$' \uf408'
  elif [[ "$git_remote" == *gitlab* ]]; then
    remote_sym=$' \uf296'
  elif [[ "$git_remote" == *bitbucket* ]]; then
    remote_sym=$' \uf171'
  elif [[ "$git_remote" == *git* ]]; then
    remote_sym=$' \uf7a1'
  else
    remote_sym=$' \uf1d2'
  fi
  printf '%s%s%s' "$subtle" "$remote_sym" "$reset"

  branch="$(git -C "$cwd" --no-optional-locks symbolic-ref --short HEAD 2>/dev/null || git -C "$cwd" --no-optional-locks rev-parse --short HEAD 2>/dev/null)"
  if [[ -n "$branch" ]]; then
    branch_icon=$'\uf418'
    printf ' %s %s%s %s%s%s %s' "$surface_bg" "$gold" "$branch_icon" "$branch" "$reset" "$surface_bg" "$reset"
  fi

  common_dir="$(git -C "$cwd" --no-optional-locks rev-parse --path-format=absolute --git-common-dir 2>/dev/null)"
  git_dir="$(git -C "$cwd" --no-optional-locks rev-parse --path-format=absolute --git-dir 2>/dev/null)"
  if [[ -n "$common_dir" && "$common_dir" != "$git_dir" ]]; then
    printf ' %s%s⛓%s' "$bold" "$pine" "$reset"
  fi

  staged=0; modified=0; deleted=0; untracked=0; renamed=0
  while IFS= read -r line; do
    [[ -n "$line" ]] || continue
    x="${line:0:1}"; y="${line:1:1}"
    [[ "$x" == "?" && "$y" == "?" ]] && (( untracked++ )) && continue
    [[ "$x" =~ [MARC] ]] && (( staged++ ))
    [[ "$y" == "M" ]] && (( modified++ ))
    [[ "$y" == "D" || "$x" == "D" ]] && (( deleted++ ))
    [[ "$x" == "R" ]] && (( renamed++ ))
  done < <(git -C "$cwd" --no-optional-locks status --porcelain=v1 2>/dev/null)

  status_str=""
  (( untracked > 0 )) && status_str+="${gold}?${untracked}${reset} "
  (( staged    > 0 )) && status_str+="${foam_fg}+${staged}${reset} "
  (( modified  > 0 )) && status_str+="${rose}!${modified}${reset} "
  (( renamed   > 0 )) && status_str+="${pine}»${renamed}${reset} "
  (( deleted   > 0 )) && status_str+="${love}-${deleted}${reset} "

  ab="$(git -C "$cwd" --no-optional-locks rev-list --left-right --count @{u}...HEAD 2>/dev/null)"
  if [[ -n "$ab" ]]; then
    behind="${ab%%$'\t'*}"
    ahead="${ab##*$'\t'}"
    (( ahead  > 0 )) && status_str+="${subtle}⇡${ahead}${reset} "
    (( behind > 0 )) && status_str+="${subtle}⇣${behind}${reset} "
  fi

  [[ -n "$status_str" ]] && printf ' %s' "${status_str% }"
fi

# --- model & context ---
printf ' %s│%s' "$THEME_BORDER" "$reset"
[[ -n "$model" ]] && printf ' %s%s%s' "$iris" "$model" "$reset"
if [[ -n "$remaining" ]]; then
  rem_int="$(printf '%.0f' "$remaining" 2>/dev/null)"
  if [[ -n "$rem_int" ]]; then
    if (( rem_int < 20 )); then
      ctx_color="$love"
    elif (( rem_int < 35 )); then
      ctx_color="$gold"
    else
      ctx_color="$muted"
    fi
    printf ' %sctx:%s%%%s' "$ctx_color" "$rem_int" "$reset"
  fi
fi

# --- vim mode ---
if [[ -n "$vim_mode" ]]; then
  if [[ "$vim_mode" == "NORMAL" ]]; then
    printf ' %s[N]%s' "$gold" "$reset"
  else
    printf ' %s[I]%s' "$foam" "$reset"
  fi
fi

printf '\n'
exit 0
