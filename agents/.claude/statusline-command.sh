#!/usr/bin/env zsh
# Claude Code status line — live-themed from dotfiles OpenCode tokens.

# Fallback palette (Rose Pine) used if statusline-theme.sh hasn't been generated yet.
THEME_MUTED=$'\033[38;2;110;106;134m'
THEME_BORDER=$'\033[38;2;64;61;82m'
THEME_SURFACE_BG=$'\033[48;2;31;29;46m'
THEME_ACCENT=$'\033[38;2;235;188;186m'
THEME_INFO=$'\033[38;2;156;207;216m'
THEME_SUCCESS=$'\033[38;2;49;116;143m'
THEME_WARNING=$'\033[38;2;246;193;119m'
THEME_ERROR=$'\033[38;2;235;111;146m'
THEME_HEADING=$'\033[38;2;196;167;231m'

theme_file="${XDG_CONFIG_HOME:-${HOME}/.config}/statusline-theme.sh"
if [[ -r "$theme_file" ]]; then
  source "$theme_file"
fi

reset=$'\033[0m'
bold=$'\033[1m'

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
printf '%s[ %s ]%s' "$THEME_INFO" "$dir_display" "$reset"

# --- git info (run from cwd) ---
in_work_tree="" common_dir="" git_dir=""
if [[ -n "$cwd" ]]; then
  {
    IFS= read -r in_work_tree
    IFS= read -r common_dir
    IFS= read -r git_dir
  } < <(git -C "$cwd" --no-optional-locks rev-parse --is-inside-work-tree --path-format=absolute --git-common-dir --git-dir 2>/dev/null)
fi

if [[ "$in_work_tree" == "true" ]]; then
  git_remote="$(git -C "$cwd" --no-optional-locks config --get remote.origin.url 2>/dev/null)"
  case "$git_remote" in
    *github*)    remote_sym=$' \uf408' ;;
    *gitlab*)    remote_sym=$' \uf296' ;;
    *bitbucket*) remote_sym=$' \uf171' ;;
    *git*)       remote_sym=$' \uf7a1' ;;
    *)           remote_sym=$' \uf1d2' ;;
  esac
  printf '%s%s%s' "$THEME_MUTED" "$remote_sym" "$reset"

  branch="" oid="" ahead=0 behind=0
  staged=0 modified=0 deleted=0 untracked=0 renamed=0
  while IFS= read -r line; do
    case "$line" in
      "# branch.oid "*)  oid="${line#\# branch.oid }" ;;
      "# branch.head "*) branch="${line#\# branch.head }" ;;
      "# branch.ab "*)
        ab="${line#\# branch.ab }"
        ahead="${ab#+}"; ahead="${ahead%% *}"
        behind="${ab##*-}"
        ;;
      "? "*) (( untracked++ )) ;;
      [12u]" "*)
        x="${line:2:1}"; y="${line:3:1}"
        [[ "$x" =~ [MARC] ]] && (( staged++ ))
        [[ "$y" == "M" ]] && (( modified++ ))
        [[ "$x" == "D" || "$y" == "D" ]] && (( deleted++ ))
        [[ "$x" == "R" ]] && (( renamed++ ))
        ;;
    esac
  done < <(git -C "$cwd" --no-optional-locks status --porcelain=v2 --branch 2>/dev/null)

  if [[ "$branch" == "(detached)" ]]; then
    branch="${oid:0:7}"
  fi
  if [[ -n "$branch" ]]; then
    branch_icon=$'\uf418'
    printf ' %s %s%s %s%s%s %s' "$THEME_SURFACE_BG" "$THEME_WARNING" "$branch_icon" "$branch" "$reset" "$THEME_SURFACE_BG" "$reset"
  fi

  if [[ -n "$common_dir" && "$common_dir" != "$git_dir" ]]; then
    printf ' %s%s⛓%s' "$bold" "$THEME_SUCCESS" "$reset"
  fi

  status_str=""
  (( untracked > 0 )) && status_str+="${THEME_WARNING}?${untracked}${reset} "
  (( staged    > 0 )) && status_str+="${THEME_INFO}+${staged}${reset} "
  (( modified  > 0 )) && status_str+="${THEME_ACCENT}!${modified}${reset} "
  (( renamed   > 0 )) && status_str+="${THEME_SUCCESS}»${renamed}${reset} "
  (( deleted   > 0 )) && status_str+="${THEME_ERROR}-${deleted}${reset} "
  (( ahead     > 0 )) && status_str+="${THEME_MUTED}⇡${ahead}${reset} "
  (( behind    > 0 )) && status_str+="${THEME_MUTED}⇣${behind}${reset} "

  [[ -n "$status_str" ]] && printf ' %s' "${status_str% }"
fi

# --- model & context ---
printf ' %s│%s' "$THEME_BORDER" "$reset"
[[ -n "$model" ]] && printf ' %s%s%s' "$THEME_HEADING" "$model" "$reset"
if [[ -n "$remaining" ]]; then
  rem_int="$(printf '%.0f' "$remaining" 2>/dev/null)"
  if [[ -n "$rem_int" ]]; then
    if (( rem_int < 20 )); then
      ctx_color="$THEME_ERROR"
    elif (( rem_int < 35 )); then
      ctx_color="$THEME_WARNING"
    else
      ctx_color="$THEME_MUTED"
    fi
    printf ' %sctx:%s%%%s' "$ctx_color" "$rem_int" "$reset"
  fi
fi

# --- vim mode ---
if [[ -n "$vim_mode" ]]; then
  if [[ "$vim_mode" == "NORMAL" ]]; then
    printf ' %s[N]%s' "$THEME_WARNING" "$reset"
  else
    printf ' %s[I]%s' "$THEME_INFO" "$reset"
  fi
fi

printf '\n'
exit 0
