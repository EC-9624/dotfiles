#!/usr/bin/env zsh
# Antigravity CLI status line — live-themed from dotfiles OpenCode tokens.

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

RESET=$'\033[0m'
BOLD=$'\033[1m'

input="$(cat)"

cwd="" model="" effort="" used_pct="" remaining_pct="" agent_state="idle"
cycle_mode="" sandbox_on="false" confirm_pending="false"
running_subagents="0" task_count="0" artifact_count="0" pending_input="0"
vim_mode="" term_width="0"

if [[ -n "$input" ]] && command -v jq >/dev/null 2>&1; then
  {
    IFS= read -r cwd
    IFS= read -r model
    IFS= read -r effort
    IFS= read -r used_pct
    IFS= read -r remaining_pct
    IFS= read -r agent_state
    IFS= read -r cycle_mode
    IFS= read -r sandbox_on
    IFS= read -r confirm_pending
    IFS= read -r running_subagents
    IFS= read -r task_count
    IFS= read -r artifact_count
    IFS= read -r pending_input
    IFS= read -r vim_mode
    IFS= read -r term_width
  } < <(printf '%s' "$input" | jq -r '
    def clean: tostring | gsub("[\r\n]+"; " ");
    (.cwd // .workspace.current_dir // "" | clean),
    (.model.display_name // "" | clean),
    (.model.effort // "" | clean),
    (if .context_window.used_percentage != null then (.context_window.used_percentage | clean) else "" end),
    (if .context_window.remaining_percentage != null then (.context_window.remaining_percentage | clean) else "" end),
    (.agent_state // "idle" | clean),
    (.cycle_mode // "" | clean),
    ((.sandbox.enabled // false) | tostring),
    ((.tool_confirmation_pending // false) | tostring),
    (([.subagents[]? | select(.status == "running")] | length) | tostring),
    ((.task_count // 0) | tostring),
    ((.artifact_count // 0) | tostring),
    ((.pending_input_count // 0) | tostring),
    (.vim.mode // "" | clean),
    ((.terminal_width // 0) | tostring)
  ' 2>/dev/null)
fi

left_out=""
left_plain=""

# --- agent state dot ---
if [[ "$confirm_pending" == "true" || "$agent_state" == "reviewing" ]]; then
  state_glyph="◉"
  state_color="$THEME_WARNING"
elif [[ "$agent_state" == "working" || "$agent_state" == "tool_use" ]]; then
  state_glyph="✦"
  state_color="$THEME_ACCENT"
elif [[ "$agent_state" == "error" ]]; then
  state_glyph="✖"
  state_color="$THEME_ERROR"
elif [[ "$agent_state" == "initializing" || "$agent_state" == "authenticating" ]]; then
  state_glyph="◌"
  state_color="$THEME_MUTED"
else
  state_glyph="●"
  state_color="$THEME_SUCCESS"
fi
left_out+="${state_color}${state_glyph}${RESET}"
left_plain+="${state_glyph}"

# --- directory ---
if [[ -n "$cwd" ]]; then
  dir_display="${cwd/#$HOME/~}"
  if (( ${#dir_display} > 36 )); then
    parts=("${(@s:/:)dir_display}")
    if (( ${#parts} > 3 )); then
      dir_display="${parts[1]}/…/${parts[-2]}/${parts[-1]}"
    fi
  fi
  left_out+=" ${THEME_INFO}[ ${dir_display} ]${RESET}"
  left_plain+=" [ ${dir_display} ]"
fi

# --- git info ---
if [[ -n "$cwd" ]] && git -C "$cwd" --no-optional-locks rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git_remote="$(git -C "$cwd" --no-optional-locks config --get remote.origin.url 2>/dev/null)"
  if [[ "$git_remote" == *github* ]]; then
    remote_sym=$'\uf408'
  elif [[ "$git_remote" == *gitlab* ]]; then
    remote_sym=$'\uf296'
  elif [[ "$git_remote" == *bitbucket* ]]; then
    remote_sym=$'\uf171'
  elif [[ "$git_remote" == *git* ]]; then
    remote_sym=$'\uf7a1'
  else
    remote_sym=$'\uf1d2'
  fi
  left_out+=" ${THEME_MUTED}${remote_sym}${RESET}"
  left_plain+=" ${remote_sym}"

  branch="$(git -C "$cwd" --no-optional-locks symbolic-ref --short HEAD 2>/dev/null || git -C "$cwd" --no-optional-locks rev-parse --short HEAD 2>/dev/null)"
  if [[ -n "$branch" ]]; then
    branch_icon=$'\uf418'
    left_out+=" ${THEME_SURFACE_BG} ${THEME_WARNING}${branch_icon} ${branch}${RESET}${THEME_SURFACE_BG} ${RESET}"
    left_plain+="  ${branch_icon} ${branch} "
  fi

  common_dir="$(git -C "$cwd" --no-optional-locks rev-parse --path-format=absolute --git-common-dir 2>/dev/null)"
  git_dir="$(git -C "$cwd" --no-optional-locks rev-parse --path-format=absolute --git-dir 2>/dev/null)"
  if [[ -n "$common_dir" && "$common_dir" != "$git_dir" ]]; then
    left_out+=" ${BOLD}${THEME_SUCCESS}⛓${RESET}"
    left_plain+=" ⛓"
  fi

  staged=0; modified=0; deleted=0; untracked=0; renamed=0
  while IFS= read -r line; do
    [[ -n "$line" ]] || continue
    x="${line:0:1}"; y="${line:1:1}"
    if [[ "$x" == "?" && "$y" == "?" ]]; then
      (( untracked++ ))
      continue
    fi
    [[ "$x" =~ [MARC] ]] && (( staged++ ))
    [[ "$y" == "M" ]] && (( modified++ ))
    [[ "$y" == "D" || "$x" == "D" ]] && (( deleted++ ))
    [[ "$x" == "R" ]] && (( renamed++ ))
  done < <(git -C "$cwd" --no-optional-locks status --porcelain=v1 2>/dev/null)

  git_stat_out=""
  git_stat_plain=""
  if (( untracked > 0 )); then
    git_stat_out+="${THEME_WARNING}?${untracked}${RESET} "
    git_stat_plain+="?${untracked} "
  fi
  if (( staged > 0 )); then
    git_stat_out+="${THEME_INFO}+${staged}${RESET} "
    git_stat_plain+="+${staged} "
  fi
  if (( modified > 0 )); then
    git_stat_out+="${THEME_ACCENT}!${modified}${RESET} "
    git_stat_plain+="!${modified} "
  fi
  if (( renamed > 0 )); then
    git_stat_out+="${THEME_INTERACTIVE}»${renamed}${RESET} "
    git_stat_plain+="»${renamed} "
  fi
  if (( deleted > 0 )); then
    git_stat_out+="${THEME_ERROR}-${deleted}${RESET} "
    git_stat_plain+="-${deleted} "
  fi

  ab="$(git -C "$cwd" --no-optional-locks rev-list --left-right --count @{u}...HEAD 2>/dev/null)"
  if [[ -n "$ab" ]]; then
    behind="${ab%%$'\t'*}"
    ahead="${ab##*$'\t'}"
    if (( ahead > 0 )); then
      git_stat_out+="${THEME_MUTED}⇡${ahead}${RESET} "
      git_stat_plain+="⇡${ahead} "
    fi
    if (( behind > 0 )); then
      git_stat_out+="${THEME_MUTED}⇣${behind}${RESET} "
      git_stat_plain+="⇣${behind} "
    fi
  fi

  if [[ -n "$git_stat_plain" ]]; then
    git_stat_out="${git_stat_out% }"
    git_stat_plain="${git_stat_plain% }"
    left_out+=" ${git_stat_out}"
    left_plain+=" ${git_stat_plain}"
  fi
fi

# --- right-side segments ---
typeset -a r_out r_plain

# Active subagents / tasks / artifacts / queued prompts
active_out=""
active_plain=""
if (( running_subagents > 0 )); then
  active_out+="${THEME_HEADING}◈${running_subagents}${RESET} "
  active_plain+="◈${running_subagents} "
fi
if (( task_count > 0 )); then
  active_out+="${THEME_INFO}⚙${task_count}${RESET} "
  active_plain+="⚙${task_count} "
fi
if (( artifact_count > 0 )); then
  active_out+="${THEME_MUTED}▤${artifact_count}${RESET} "
  active_plain+="▤${artifact_count} "
fi
if (( pending_input > 0 )); then
  active_out+="${THEME_WARNING}…${pending_input}${RESET} "
  active_plain+="…${pending_input} "
fi
if [[ -n "$active_plain" ]]; then
  r_out+=("${active_out% }")
  r_plain+=("${active_plain% }")
fi

# Model (+ effort if not already in display_name)
if [[ -n "$model" ]]; then
  model_label="$model"
  if [[ -n "$effort" && "$model_label" != *"("* ]]; then
    model_label+=" (${effort})"
  fi
  r_out+=("${THEME_HEADING}${model_label}${RESET}")
  r_plain+=("${model_label}")
fi

# Context usage bar
used_int=""
if [[ -n "$used_pct" ]]; then
  used_int="$(printf '%.0f' "$used_pct" 2>/dev/null)"
elif [[ -n "$remaining_pct" ]]; then
  rem_int="$(printf '%.0f' "$remaining_pct" 2>/dev/null)"
  [[ -n "$rem_int" ]] && used_int=$(( 100 - rem_int ))
fi

if [[ -n "$used_int" ]]; then
  (( used_int < 0 )) && used_int=0
  (( used_int > 100 )) && used_int=100
  bar_width=6
  filled=$(( (used_int * bar_width + 50) / 100 ))
  (( filled > bar_width )) && filled=$bar_width
  (( used_int > 0 && filled == 0 )) && filled=1
  empty=$(( bar_width - filled ))

  filled_bar="${(l:filled::█:)}"
  empty_bar="${(l:empty::░:)}"

  if (( used_int >= 85 )); then
    bar_color="$THEME_ERROR"
    pct_color="$THEME_ERROR"
  elif (( used_int >= 65 )); then
    bar_color="$THEME_WARNING"
    pct_color="$THEME_WARNING"
  else
    bar_color="$THEME_INTERACTIVE"
    pct_color="$THEME_MUTED"
  fi
  r_out+=("${bar_color}${filled_bar}${THEME_BORDER}${empty_bar}${RESET} ${pct_color}${used_int}%${RESET}")
  r_plain+=("${filled_bar}${empty_bar} ${used_int}%")
fi

# Execution mode / sandbox / vim badge
mode_out=""
mode_plain=""
case "$cycle_mode" in
  auto)
    mode_out+="${THEME_SURFACE_BG} ${THEME_SUCCESS}auto${RESET}${THEME_SURFACE_BG} ${RESET}"
    mode_plain+=" auto "
    ;;
  plan)
    mode_out+="${THEME_SURFACE_BG} ${THEME_INFO}plan${RESET}${THEME_SURFACE_BG} ${RESET}"
    mode_plain+=" plan "
    ;;
  accept-edits)
    mode_out+="${THEME_SURFACE_BG} ${THEME_WARNING}edits${RESET}${THEME_SURFACE_BG} ${RESET}"
    mode_plain+=" edits "
    ;;
esac

if [[ "$sandbox_on" == "true" ]]; then
  lock_sym=$'\uf023'
  [[ -n "$mode_plain" ]] && { mode_out+=" "; mode_plain+=" "; }
  mode_out+="${THEME_SUCCESS}${lock_sym}${RESET}"
  mode_plain+="${lock_sym}"
fi

if [[ -n "$vim_mode" ]]; then
  [[ -n "$mode_plain" ]] && { mode_out+=" "; mode_plain+=" "; }
  case "$vim_mode" in
    NORMAL)
      mode_out+="${THEME_SURFACE_BG} ${THEME_WARNING}N${RESET}${THEME_SURFACE_BG} ${RESET}"
      mode_plain+=" N "
      ;;
    INSERT)
      mode_out+="${THEME_SURFACE_BG} ${THEME_INFO}I${RESET}${THEME_SURFACE_BG} ${RESET}"
      mode_plain+=" I "
      ;;
    VISUAL*)
      mode_out+="${THEME_SURFACE_BG} ${THEME_HEADING}V${RESET}${THEME_SURFACE_BG} ${RESET}"
      mode_plain+=" V "
      ;;
  esac
fi

if [[ -n "$mode_plain" ]]; then
  r_out+=("$mode_out")
  r_plain+=("$mode_plain")
fi

# Join right segments with subtle divider
right_out=""
right_plain=""
sep_out=" ${THEME_BORDER}│${RESET} "
sep_plain=" │ "
for (( i = 1; i <= ${#r_out}; i++ )); do
  if (( i > 1 )); then
    right_out+="$sep_out"
    right_plain+="$sep_plain"
  fi
  right_out+="${r_out[i]}"
  right_plain+="${r_plain[i]}"
done

# --- adaptive 1-line / 2-line layout ---
if [[ -z "$right_plain" ]]; then
  printf '%s\n' "$left_out"
elif (( term_width > 0 )); then
  left_len=${#left_plain}
  right_len=${#right_plain}
  gap=$(( term_width - left_len - right_len ))
  if (( gap >= 2 )); then
    pad="${(l:gap:: :)}"
    printf '%s%s%s\n' "$left_out" "$pad" "$right_out"
  else
    printf '%s\n  %s\n' "$left_out" "$right_out"
  fi
else
  printf '%s  %s│%s  %s\n' "$left_out" "$THEME_BORDER" "$RESET" "$right_out"
fi

exit 0
