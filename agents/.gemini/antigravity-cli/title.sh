#!/usr/bin/env zsh
# Antigravity CLI dynamic terminal title (plain text, single line).

input="$(cat)"

cwd="" agent_state="idle" confirm_pending="false" conv_title=""

if [[ -n "$input" ]] && command -v jq >/dev/null 2>&1; then
  {
    IFS= read -r cwd
    IFS= read -r agent_state
    IFS= read -r confirm_pending
    IFS= read -r conv_title
  } < <(printf '%s' "$input" | jq -r '
    def clean: tostring | gsub("[\r\n\t]+"; " ") | gsub("^ +| +$"; "");
    (.cwd // .workspace.current_dir // "" | clean),
    (.agent_state // "idle" | clean),
    ((.tool_confirmation_pending // false) | tostring),
    (.conversation_title // "" | clean)
  ' 2>/dev/null)
fi

if [[ "$confirm_pending" == "true" || "$agent_state" == "reviewing" ]]; then
  icon="◉"
elif [[ "$agent_state" == "working" || "$agent_state" == "tool_use" ]]; then
  icon="✦"
elif [[ "$agent_state" == "error" ]]; then
  icon="✖"
elif [[ "$agent_state" == "initializing" || "$agent_state" == "authenticating" ]]; then
  icon="◌"
else
  icon="●"
fi

project="agy"
if [[ -n "$cwd" ]]; then
  project="${cwd:t}"
  [[ -z "$project" ]] && project="/"
fi

if [[ -n "$conv_title" ]]; then
  if (( ${#conv_title} > 36 )); then
    conv_title="${conv_title:0:35}…"
  fi
  printf '%s %s · %s\n' "$icon" "$project" "$conv_title"
elif [[ "$confirm_pending" == "true" ]]; then
  printf '%s %s · confirm\n' "$icon" "$project"
else
  printf '%s %s\n' "$icon" "$project"
fi

exit 0
