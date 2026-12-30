# Dotfiles

Apple Silicon macOS configuration managed with GNU Stow.

## Setup

Install [Homebrew](https://brew.sh/) and Xcode CLT (`xcode-select --install`), then:

```bash
git clone <your-repo-url> ~/Code/dotfiles
cd ~/Code/dotfiles
./dot init
brew install --cask ghostty font-jetbrains-mono-nerd-font
git clone https://github.com/tmux-plugins/tpm ~/.tmux/plugins/tpm # optional (Ctrl+Space, Shift+I in tmux)
./dot doctor
```

`./dot init` installs `Brewfile`, Bun, `mcp/` deps, OpenCode, Oh My Zsh, and runs Stow (putting `dot` on `PATH` at `~/.local/bin/dot` in new shells). Install Codex, Claude Code, Pi, Antigravity, and Rex separately.

## Commands

| Command | Purpose |
| --- | --- |
| `dot init` | Bootstrap a new machine and deploy links |
| `dot stow` | Refresh Stow symlinks and seed missing defaults |
| `dot doctor` | Check tools, paths, and Stow conflicts |
| `dot test` | Run all tests (Stow, Rex, themes, MCP) |
| `dot mcp <list\|diff\|sync\|doctor>` | Sync work MCPs to OpenCode, Pi, AGY, Claude Code, and Codex |
| `dot codemode <serve\|doctor>` | Antigravity Companion Code Mode MCP server and health check |
| `dot theme <name\|list\|pick\|build>` | Switch, preview (`fzf`), or build shared themes |

## Layout

| Path | Target | Contents |
| --- | --- | --- |
| `home/` | `~/` | Zsh, Git, Vim, npm |
| `config/` | `~/.config/` | Neovim, Rex, themes, OpenCode, tmux, Ghostty, Yazi, Zed |
| `agents/` | `~/` | `.agents/skills`, `.claude`, `.codex`, `.gemini`, `.pi` |
| `bin/` | `~/.local/bin/` | `dot`, `agy-codemode`, `mcp-headers` |
| `defaults/` | seeded once | Writable initial configs (`~/.gemini/`, `opencode/cli.json`, `lazygit/config.yml`) |
| `mcp/` | not stowed | Work MCP catalog (`work.json`), 5-client sync, header helper, AGY Code Mode |
| `tests/` | not stowed | Stow, Rex Lua, and theme test suites |

## Work MCPs

1. Store one-line static header secrets in `~/.local/state/dotfiles/mcp/secrets/` (`700` dir, `600` files): `NEW_RELIC_API_KEY`, `DEVIN_AUTHORIZATION` (with `Bearer `), `DEVIN_ORG_ID`.
2. Ignore `/opencode.json`, `/.pi/mcp.json`, `/.agents/mcp_config.json`, `/.mcp.json`, and `/.codex/config.toml` in each work repo's `.git/info/exclude`.
3. Edit `mcp/work.json`, then run `dot mcp diff`, `dot mcp sync`, and `dot mcp doctor`.
4. Sign in to OAuth servers via `/mcp` (`codex mcp login <name>` / `claude mcp login <name>`). AGY Companion Code Mode (`dot codemode doctor`) reuses Antigravity's own OAuth tokens read-only.

## Themes

Edit or add `config/themes/<name>/palette.json` and run `dot theme build` (plus `dot stow` for new presets). In Rex, press `Ctrl+Space` then `Shift+T` for the live picker.
