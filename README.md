# Dotfiles

Personal configuration for Apple Silicon macOS, managed with GNU Stow.

## Setup

Install [Homebrew](https://brew.sh/) and Xcode command-line tools (`xcode-select --install`), then:

```bash
git clone <your-repo-url> ~/Code/dotfiles
cd ~/Code/dotfiles
./dot init
brew install --cask ghostty font-jetbrains-mono-nerd-font
git clone https://github.com/tmux-plugins/tpm ~/.tmux/plugins/tpm
./dot doctor
```

Skip the TPM clone if already installed. In tmux, press `Ctrl+Space`, then `Shift+I` to install plugins.

`./dot init` installs the Homebrew bundle, Bun, OpenCode, and Oh My Zsh, then links `home/` into `$HOME`. Install Codex, Claude Code, [Pi](https://pi.dev/), Antigravity, and Rex separately. Back up and reconcile existing config files if Stow reports conflicts.

## Commands

| Command | Purpose |
| --- | --- |
| `./dot init` | Bootstrap this machine |
| `./dot stow` | Refresh config symlinks |
| `./dot doctor` | Check commands, config paths, and Stow conflicts |
| `./dot mcp list` | Show work projects and servers |
| `./dot mcp diff` | Preview server additions, changes and removals |
| `./dot mcp sync` | Apply the work servers to OpenCode, Pi and Antigravity |
| `./dot mcp doctor` | Check local credentials and config drift without connecting |
| `./dot theme <name>` | Switch the shared theme |

## Configuration

Edit files under `home/`; Stow links them to the matching paths in `$HOME`.

| Tool | Config under `home/` |
| --- | --- |
| Shell | `.zshenv`, `.zprofile`, `.zshrc` |
| Ghostty | `.config/ghostty/config` |
| tmux | `.config/tmux/tmux.conf` |
| Rex | `.config/rex/` (`keys.lua`, `popups.lua`, `floating.lua`) |
| Neovim | `.config/nvim/` |
| OpenCode (`oc`) | `.config/opencode/opencode.json`, `cli.json` |
| Codex | `.codex/config.toml` |
| Claude Code (`cc`) | `.claude/settings.json` |
| Pi | `.pi/agent/settings.json`, `models.json`, `mcp.json` |
| Antigravity (`agy`) | `.gemini/antigravity-cli/title.sh`; Stow setup copies missing settings from `defaults/agy/` once |

### Work MCP servers

Edit [mcp/work.json](mcp/work.json), then run `./dot mcp diff` and `./dot mcp sync`.
All listed projects (paths relative to `$HOME`) get the same servers. Pi keeps its New Relic alias and Atlassian URL.

Sync replaces the server maps in `opencode.json`, `.pi/mcp.json` and `.agents/mcp_config.json`, preserving other settings. A server added manually to a managed map will be removed on the next sync. Removing a project from the list leaves its files alone. Global configs, Claude, Codex and the gateway are independent.

On a new machine:

1. Install Node.js 22.12+ and run `bun install --cwd mcp --frozen-lockfile --ignore-scripts`. AGY uses the pinned `mcp-remote` bridge for New Relic and Devin so their headers stay out of project files.
2. Store each complete header value on one line in `~/.local/state/dotfiles/mcp/secrets/` (directory mode `700`, files `600`). The filenames are `NEW_RELIC_API_KEY`, `DEVIN_AUTHORIZATION` (including `Bearer `), and `DEVIN_ORG_ID`. To rotate a credential, replace its file and reconnect the server.
3. Ensure each checkout ignores `/opencode.json`, `/.pi/mcp.json` and `/.agents/mcp_config.json`, using `.git/info/exclude` for local rules. Sync requires regular JSON files or missing targets.
4. Preview, sync, and trust the workspaces in Pi and AGY where appropriate. Use `/mcp` inside each agent to check sign-in and connection status.

Run the isolated tests with `bun test tests/mcp.test.ts`.

### Status line

The Claude Code status line follows the active OpenCode theme.

`scripts/` holds the Yazi theme generator; `tests/` holds the Rex and theme tests.

`packages/bundle` lists Homebrew dependencies. Agents share skills from `home/.agents/skills/`.

Keep credentials, session history, and caches outside Git. Codex and Pi can update managed settings at runtime; review diffs before committing.
