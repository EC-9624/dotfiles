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

`./dot init` installs the [Brewfile](Brewfile), Bun, locked dependencies under `mcp/`, OpenCode and Oh My Zsh, then runs Stow. Install Codex, Claude Code, [Pi](https://pi.dev/), Antigravity and Rex separately. Back up and reconcile existing config files if Stow reports conflicts.

## Commands

Once stowed, `dot` is available on `PATH` (via `~/.local/bin/dot`).

| Command | Purpose |
| --- | --- |
| `dot init` | Bootstrap this machine |
| `dot stow` | Refresh config symlinks |
| `dot doctor` | Check commands, config paths, and Stow conflicts |
| `dot test` | Run all repository test suites and theme checks |
| `dot mcp list` | Show work projects and servers |
| `dot mcp diff` | Preview server additions, changes and removals |
| `dot mcp sync` | Apply work servers to OpenCode, Pi, Antigravity, Claude Code, and Codex |
| `dot mcp doctor` | Check local credentials, Codex trust, and config drift without connecting |
| `dot codemode doctor` | Check Antigravity Companion Code Mode runtime, secrets, and OAuth tokens |
| `dot theme <name>` | Switch the shared theme |
| `dot theme list` | List installed presets |
| `dot theme pick` | Preview themes in fzf |
| `dot theme build` | Generate per-app theme files from `palette.json` |

## Configuration

Stow links these four directories. Edit a linked file here or at its destination, then reload the application. Run `./dot stow` after adding or moving files.

| Directory | Destination | Contents |
| --- | --- | --- |
| `home/` | `~/` | Zsh, Git, Vim and npm dotfiles |
| `config/` | `~/.config/` | Neovim, Rex, themes, OpenCode, tmux, Ghostty, Yazi, Zed and other app configs |
| `agents/` | `~/` | `.agents/skills`, `.claude`, `.codex`, `.gemini` and `.pi` |
| `bin/` | `~/.local/bin/` | Executable helpers |

`defaults/` supplies initial settings for apps that write their own files. Stow setup only copies missing files. Edit local preferences in `~/.gemini/`, `~/.config/opencode/cli.json` and `~/.config/lazygit/config.yml`. Change the defaults for future installations. The theme switcher updates theme fields in the live copies. OpenCode's `opencode.json` stays linked.

### What runs when

Everyday editing uses the linked files directly. Keep the checkout in place. Neither the shell nor the editor runs `dot` at startup.

| Task | Tools |
| --- | --- |
| Deploy links | Bash and GNU Stow |
| Apply a theme | Bash, jq and yq |
| Preview themes | fzf and Python 3 (standard library only) |
| Run Rex and Neovim configs | Each app's built-in Lua; LuaJIT runs the Rex tests |
| Sync work MCP settings | Bun runs TypeScript in `mcp/`; AGY uses Node.js for its header bridge |

Shared skills live at `~/.agents/skills`. A separate `~/.claude/skills` directory is optional.

### Updating an older checkout

For machines still using the single `home/` package:

1. Back up local changes, including OpenCode's `cli.json`, `service.json`, custom themes and LazyGit's `config.yml`. Never commit `service.json`.
2. Run `stow -D -d "$PWD" -t "$HOME" home` from the old checkout **before** updating.
3. After updating, move any leftover app data out of `home/.config/`. Restore the writable files to real directories under `~/.config/`, then run `./dot stow`.

### Work MCP servers

Edit [mcp/work.json](mcp/work.json), then run `./dot mcp diff` and `./dot mcp sync`.
All listed projects (paths relative to `$HOME`) get the same servers. Pi keeps its New Relic alias and Atlassian URL.

Sync replaces the managed server maps in `opencode.json`, `.pi/mcp.json`, `.agents/mcp_config.json`, `.mcp.json` (Claude Code), and `.codex/config.toml` (Codex, inside a managed marker block), preserving other settings. A server added manually to a managed map will be removed on the next sync. Removing a project from the list leaves its files alone. Global configs and plugins (such as `figma@claude-plugins-official`) remain independent.

On a new machine:

1. `./dot init` installs Node.js and the pinned `mcp-remote` bridge (for AGY), plus Stows `~/.local/bin/mcp-headers` (for Codex `http_headers_helper` and Claude Code `headersHelper`). To refresh `mcp/` deps with Node.js 22.12+ installed, run `bun install --cwd mcp --frozen-lockfile --ignore-scripts`.
2. Store each complete header value on one line in `~/.local/state/dotfiles/mcp/secrets/` (directory mode `700`, files `600`). The filenames are `NEW_RELIC_API_KEY`, `DEVIN_AUTHORIZATION` (including `Bearer `), and `DEVIN_ORG_ID`. To rotate a credential, replace its file and reconnect the server.
3. Ensure each checkout ignores `/opencode.json`, `/.pi/mcp.json`, `/.agents/mcp_config.json`, `/.mcp.json`, and `/.codex/config.toml`, using `.git/info/exclude` for local rules. Sync requires regular files or missing targets.
4. Preview, sync, and trust the workspaces in Pi, AGY, Codex, and Claude Code where appropriate. Use `/mcp` (or `codex mcp login <name>` / `claude mcp login <name>`) to sign in.

The sync script, Companion Code Mode server, and Bun dependencies live in `mcp/`. Run the isolated tests with `bun test mcp/`.

### Shared themes

Presets and their scripts live in `config/themes/` (dark and light variants). Each preset defines a small `palette.json`, and `./dot theme build` (Python 3 stdlib) generates `opencode.json`, `pi.json`, `statusline.sh`, `lazygit.yml`, `yazi.tmTheme`, `rex.theme`, `rex/<Name>`, and `ghostty.conf`.

`~/.config/current-theme` selects the active preset. Ghostty, Yazi, and Neovim read it directly; switching copies pre-built palettes for Pi and Claude Code and updates OpenCode, Rex, and LazyGit.

In Rex press `Ctrl+Space`, then `Shift+T` to run `~/.config/themes/scripts/picker.py` directly. Move to preview, `Enter` to keep, `Esc` to restore. LazyGit updates on confirmation. You can also run `~/.config/themes/scripts/theme.sh <name>` without `dot`.

To add a theme or change a color, create or edit `config/themes/<name>/palette.json` and run `./dot theme build` (then `./dot stow` if you added a new preset). Neovim uses a shared palette colorscheme by default, or the optional `neovim` plugin field in `palette.json`.

### Checks

```sh
dot test
```

Runs `tests/stow.sh`, LuaJIT Rex tests, Python theme unit tests, `dot theme build --check`, and `bun test mcp/`.

Keep credentials, session history, and caches outside Git. Codex and Pi can update managed settings at runtime; review diffs before committing.
