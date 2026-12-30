export EDITOR="nvim"
export VISUAL="nvim"

if [[ -d /opt/homebrew ]]; then
  export HOMEBREW_PREFIX="/opt/homebrew"
elif [[ -d /home/linuxbrew/.linuxbrew ]]; then
  export HOMEBREW_PREFIX="/home/linuxbrew/.linuxbrew"
fi

if [[ "$(uname -s)" == "Darwin" ]]; then
  export PNPM_HOME="$HOME/Library/pnpm"
else
  export PNPM_HOME="${XDG_DATA_HOME:-$HOME/.local/share}/pnpm"
fi
export BUN_INSTALL="$HOME/.bun"

typeset -U path PATH
path=(
  "$HOME/.blood/bin"
  "$HOME/.opencode/bin"
  "$HOME/.local/bin"
  "${MISE_DATA_DIR:-$HOME/.local/share/mise}/shims"
  "$BUN_INSTALL/bin"
  ${HOMEBREW_PREFIX:+"$HOMEBREW_PREFIX/bin" "$HOMEBREW_PREFIX/sbin"}
  "/Applications/Obsidian.app/Contents/MacOS"
  "/usr/local/bin"
  "/usr/local/sbin"
  "$PNPM_HOME"
  "$HOME/.cargo/bin"
  $path
  "$HOME/go/bin"
)

export PATH
