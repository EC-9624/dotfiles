# oh-my-zsh
export ZSH="$HOME/.oh-my-zsh"
ZSH_THEME=""
plugins=(git)

# extra tab completions
if [[ -n "${HOMEBREW_PREFIX:-}" && -d "$HOMEBREW_PREFIX/share/zsh-completions" ]]; then
  fpath=("$HOMEBREW_PREFIX/share/zsh-completions" $fpath)
fi
[[ -r "$ZSH/oh-my-zsh.sh" ]] && source "$ZSH/oh-my-zsh.sh"

# vim editing
set -o vi

# runtime & tool versions (mise replaces fnm)
command -v mise >/dev/null && eval "$(mise activate zsh)"

# prompt
command -v starship >/dev/null && eval "$(starship init zsh)"

# bun completions
[[ -r "$HOME/.bun/_bun" ]] && source "$HOME/.bun/_bun"

# history (shared across terminals)
HISTSIZE=5000
HISTFILE="$HOME/.zsh_history"
SAVEHIST=$HISTSIZE
setopt APPEND_HISTORY
setopt SHARE_HISTORY
setopt HIST_IGNORE_SPACE
setopt HIST_IGNORE_ALL_DUPS
setopt HIST_SAVE_NO_DUPS
setopt HIST_FIND_NO_DUPS

# history navigation
bindkey '^[[A' history-search-backward
bindkey '^[[B' history-search-forward
bindkey -M viins '^P' up-line-or-beginning-search
bindkey -M viins '^N' down-line-or-beginning-search

# fuzzy finder
export FZF_DEFAULT_COMMAND="fd --hidden --strip-cwd-prefix --exclude .git"
export FZF_CTRL_T_COMMAND="$FZF_DEFAULT_COMMAND"
export FZF_ALT_C_COMMAND="fd --type=d --hidden --strip-cwd-prefix --exclude .git"
export FZF_CTRL_T_OPTS="--preview 'bat --color=always -n --line-range :500 {}'"
export FZF_ALT_C_OPTS="--preview 'eza --tree --color=always {} | head -200'"

# completion styling
zstyle ':completion:*' matcher-list 'm:{a-z}={A-Za-z}'
if [[ -n "${LS_COLORS:-}" ]]; then
  zstyle ':completion:*' list-colors "${(s.:.)LS_COLORS}"
fi
zstyle ':completion:*' menu no
zstyle ':fzf-tab:complete:cd:*' fzf-preview 'eza --tree --color=always $realpath | head -200'
zstyle ':fzf-tab:complete:__zoxide_z:*' fzf-preview 'eza --tree --color=always $realpath | head -200'

# plugins (cross-platform: Homebrew on macOS/Linux, system packages on Linux/WSL)
_source_first() {
  local f
  for f in "$@"; do
    if [[ -r "$f" ]]; then
      source "$f"
      return 0
    fi
  done
}

_source_first \
  "${HOMEBREW_PREFIX:-}/opt/fzf-tab/share/fzf-tab/fzf-tab.zsh" \
  /usr/share/fzf-tab/fzf-tab.zsh

# fuzzy finder keybindings (Ctrl-R, Ctrl-T, Alt-C)
if ! _source_first \
  "${HOMEBREW_PREFIX:-}/opt/fzf/shell/key-bindings.zsh" \
  /usr/share/doc/fzf/examples/key-bindings.zsh \
  /usr/share/fzf/key-bindings.zsh; then
  command -v fzf >/dev/null && eval "$(fzf --zsh 2>/dev/null || true)"
fi

# smarter directory jumping (z, zi)
command -v zoxide >/dev/null && eval "$(zoxide init zsh)"

# command autosuggestions
ZSH_AUTOSUGGEST_ACCEPT_WIDGETS=(
  forward-char
  end-of-line
  vi-forward-char
  vi-end-of-line
  emacs-forward-word
  vi-forward-word
  vi-forward-word-end
  vi-add-eol
)
_source_first \
  "${HOMEBREW_PREFIX:-}/share/zsh-autosuggestions/zsh-autosuggestions.zsh" \
  /usr/share/zsh-autosuggestions/zsh-autosuggestions.zsh
bindkey -M viins '^Y' autosuggest-accept

# syntax highlighting (keep near the end of .zshrc)
_source_first \
  "${HOMEBREW_PREFIX:-}/share/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh" \
  /usr/share/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh

unset -f _source_first

# aliases
alias vim="nvim"
alias ls="eza --icons=always"
alias ll="eza --icons=always -l --group-directories-first"
alias la="eza --icons=always -la --group-directories-first"
alias lzg="lazygit"
alias brewup="brew update && brew upgrade"
alias oc="opencode"
alias cc="claude"

# functions
function y() {
  local tmp cwd
  tmp="$(mktemp -t "yazi-cwd.XXXXXX")"
  command yazi "$@" --cwd-file="$tmp"
  cwd="$(<"$tmp")"
  if [ -n "$cwd" ] && [ "$cwd" != "$PWD" ] && [ -d "$cwd" ]; then
    builtin cd -- "$cwd"
  fi
  rm -f -- "$tmp"
}

# machine-specific overrides and secrets
[[ -f ~/.zshrc.local ]] && source ~/.zshrc.local
