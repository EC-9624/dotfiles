# Dotfiles

Cross-platform configuration (macOS Apple Silicon, Linux, Windows/WSL) managed with [mise](https://mise.jdx.dev/).

## Setup

```bash
git clone <your-repo-url> ~/Code/dotfiles
cd ~/Code/dotfiles
./dot init
./dot doctor
```

`./dot init` installs `mise` (if missing), trusts `mise.toml`, and runs `mise bootstrap`: host packages (`brew` / `brew-cask` / `apt`), cross-platform CLI tools & runtimes (`node`, `bun`, `neovim`, `ripgrep`, etc.), dotfiles, `mcp/` deps, Oh My Zsh, TPM, OpenCode, and the default theme. Install Codex, Claude Code, Pi, Antigravity, and Rex separately.

## Commands

After initial setup, `dot` is on `PATH` (`~/.local/bin/dot`) in new shells.

| Command | Purpose |
| --- | --- |
| `dot init` | Full machine bootstrap (`mise bootstrap`) |
| `dot apply` | Apply dotfiles (symlinks, merges, templates, seed-once defaults) + theme |
| `dot status` / `dot diff` | Inspect or preview dotfile changes |
| `dot doctor` | Check tools, paths, and `mise dot status` |
| `dot test` | Run all tests (mise deploy, Rex, themes, MCP) |
| `dot mcp <list\|diff\|sync\|doctor>` | Sync work MCPs to OpenCode, Pi, AGY, Claude Code, and Codex |
| `dot codemode <serve\|doctor>` | Antigravity Companion Code Mode MCP server and health check |
| `dot theme <name\|list\|pick\|build>` | Switch, preview (`fzf`), or build shared themes |

## Layout

| Path | Target | Notes |
| --- | --- | --- |
| `mise.toml` | repo root | Machine bootstrap packages, dotfile groups/merges/templates, and tasks |
| `home/` | `~/` | Zsh (`mise activate`), Git, Vim, npm (`symlink-each`) |
| `config/` | `~/.config/` | `mise/config.toml` (global tools), Neovim, Rex, themes, OpenCode, tmux, Ghostty, Yazi, Zed (`symlink-each`) |
| `agents/` | `~/` | `.agents/skills`, `.claude`, `.codex`, `.gemini`, `.pi` (shared settings merged via `merge = true`) |
| `bin/` | `~/.local/bin/` | `dot`, `agy-codemode`, `mcp-headers` (`symlink-each`) |
| `defaults/` | seeded once | Writable initial configs (`create_if_missing = true`, mode `0600`) |
| `mcp/` | not deployed | Work MCP catalog (`work.json`), 5-client sync, header helper, AGY Code Mode |
| `tests/` | not deployed | Mise deploy, Rex Lua, and theme test suites |

## Work MCPs

1. Store one-line static header secrets in `~/.local/state/dotfiles/mcp/secrets/` (`700` dir, `600` files): `NEW_RELIC_API_KEY`, `DEVIN_AUTHORIZATION` (with `Bearer `), `DEVIN_ORG_ID`.
2. Ignore `/opencode.json`, `/.pi/mcp.json`, `/.agents/mcp_config.json`, `/.mcp.json`, and `/.codex/config.toml` in each work repo's `.git/info/exclude`.
3. Edit `mcp/work.json`, then run `dot mcp diff`, `dot mcp sync`, and `dot mcp doctor`.
4. Sign in to OAuth servers via `/mcp` (`codex mcp login <name>` / `claude mcp login <name>`). AGY Companion Code Mode (`dot codemode doctor`) reuses Antigravity's own OAuth tokens read-only.

## Themes

Edit or add `config/themes/<name>/palette.json` and run `dot theme build`. In Rex, press `Ctrl+Space` then `Shift+T` for the live picker.
