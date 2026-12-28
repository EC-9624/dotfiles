local uv = vim.uv
local link = vim.fn.expand("~/.config/current-theme")
local syntax = require("0xec.theme.syntax")

local function selected_dir()
	local dir, err = uv.fs_realpath(link)
	return assert(dir, err)
end

local function parse_hex(hex)
	return tonumber(hex:sub(2, 3), 16), tonumber(hex:sub(4, 5), 16), tonumber(hex:sub(6, 7), 16)
end

local function mix(a, b, t)
	local ar, ag, ab = parse_hex(a)
	local br, bg, bb = parse_hex(b)
	return ("#%02x%02x%02x"):format(
		math.floor(ar + (br - ar) * t + 0.5),
		math.floor(ag + (bg - ag) * t + 0.5),
		math.floor(ab + (bb - ab) * t + 0.5)
	)
end

local function read_palette(dir)
	local path = dir .. "/palette.json"
	local file, open_error = io.open(path, "r")
	if not file then
		error(("cannot read theme palette from %s: %s"):format(path, open_error))
	end
	local content = file:read("*a")
	file:close()
	local ok, data = pcall(vim.json.decode, content)
	if
		not ok
		or type(data) ~= "table"
		or type(data.colors) ~= "table"
		or type(data.roles) ~= "table"
		or (data.mode ~= "dark" and data.mode ~= "light")
	then
		error(("invalid theme palette: %s"):format(path))
	end

	local c = data.colors
	local function resolve(value)
		return c[value] or value
	end
	local r = {}
	for k, v in pairs(data.roles) do
		r[k] = resolve(v)
	end
	local diff = data.diff or {}
	local added = resolve(diff.added or r.success)
	local removed = resolve(diff.removed or r.error)

	local colors = {
		base = c.bg,
		surface = c.surface,
		overlay = c.overlay,
		muted = c.muted,
		subtle = c.subtle,
		text = c.fg,
		love = r.error,
		gold = r.warning,
		rose = r.accent,
		pine = r.interactive,
		foam = r.info,
		iris = r.heading,
		highlight_med = c.border,
		highlight_high = c.selection,
		none = "NONE",
	}

	local syntax_colors = {
		comment = r.comment,
		keyword = r.keyword,
		["function"] = r["function"],
		variable = r.variable,
		string = r.string,
		number = r.number,
		type = r.type,
		operator = r.operator,
		punctuation = r.punctuation,
	}

	return {
		slug = vim.fs.basename(dir),
		mode = data.mode,
		transparent = data.transparent ~= false,
		neovim = data.neovim,
		colors = colors,
		syntax = syntax_colors,
		roles = r,
		diff = {
			added = added,
			removed = removed,
			bg_added = diff.bg_added and resolve(diff.bg_added) or mix(c.bg, added, 0.16),
			bg_removed = diff.bg_removed and resolve(diff.bg_removed) or mix(c.bg, removed, 0.16),
		},
	}
end

local function apply_ui_highlights(colors)
	local groups = {
		NormalFloat = { fg = colors.text, bg = colors.surface },
		FloatBorder = { fg = colors.iris, bg = colors.surface },
		FloatTitle = { fg = colors.iris, bg = colors.surface, bold = true },

		SnacksPickerListCursorLine = { fg = colors.text, bg = colors.highlight_high, bold = true },
		FFFCursorLine = { fg = colors.text, bg = colors.highlight_high, bold = true },
		FFFSelectedActive = { fg = colors.foam, bg = colors.highlight_high, bold = true },

		NeoTreeNormal = { fg = colors.text, bg = colors.none },
		NeoTreeNormalNC = { fg = colors.subtle, bg = colors.none },
		NeoTreeEndOfBuffer = { fg = colors.none, bg = colors.none },
		NeoTreeFloatBorder = { fg = colors.muted, bg = colors.none },
		NeoTreeFloatTitle = { fg = colors.base, bg = colors.foam, bold = true },
		NeoTreeTitleBar = { fg = colors.base, bg = colors.iris, bold = true },
		NeoTreeDirectoryName = { fg = colors.foam },
		NeoTreeDirectoryIcon = { fg = colors.foam },
		NeoTreeRootName = { fg = colors.iris, bold = true },
		NeoTreeGitAdded = { fg = colors.foam },
		NeoTreeGitModified = { fg = colors.gold },
		NeoTreeGitDeleted = { fg = colors.love },
		NeoTreeGitUntracked = { fg = colors.iris },
		NeoTreeIndentMarker = { fg = colors.highlight_med },
		NeoTreeExpander = { fg = colors.muted },
		NeoTreeCursorLine = { bg = colors.overlay },

		SnacksIndent = { fg = colors.highlight_med },
		SnacksIndentScope = { fg = colors.love },
		SnacksIndentChunk = { fg = colors.foam },

		OilFile = { fg = colors.text },
		OilLink = { fg = colors.iris },
		OilOrphanLink = { fg = colors.love },
		OilLinkTarget = { fg = colors.muted },
		OilSocket = { fg = colors.pine },
	}
	for group, settings in pairs(groups) do
		vim.api.nvim_set_hl(0, group, settings)
	end
end

local function apply_palette_colorscheme(palette)
	local c = palette.colors
	local bg = palette.transparent and c.none or c.base
	vim.g.colors_name = nil
	vim.o.background = palette.mode
	vim.cmd("highlight clear")
	vim.g.colors_name = "dotfiles-" .. palette.slug

	local groups = {
		Normal = { fg = c.text, bg = bg },
		NormalNC = { link = "Normal" },
		WinSeparator = { fg = c.highlight_med },
		LineNr = { fg = c.muted },
		CursorLineNr = { fg = c.pine, bold = true },
		CursorLine = { bg = c.overlay },
		Visual = { fg = c.text, bg = c.highlight_high },
		Pmenu = { link = "NormalFloat" },
		PmenuSel = { link = "Visual" },
		Search = { fg = c.base, bg = c.pine },
		Directory = { fg = c.pine },
		-- Transparent lualine sections inherit these, not Normal.
		StatusLine = { fg = c.text, bg = c.surface },
		StatusLineNC = { fg = c.muted, bg = c.surface },
		DiagnosticError = { fg = palette.roles.error },
		DiagnosticWarn = { fg = palette.roles.warning },
		DiagnosticInfo = { fg = palette.roles.info },
		DiagnosticHint = { fg = palette.roles.heading },
		DiffAdd = { bg = palette.diff.bg_added },
		DiffDelete = { fg = palette.diff.removed, bg = palette.diff.bg_removed },
		DiffChange = { bg = c.overlay },
		DiffText = { link = "Visual" },
	}
	for group, settings in pairs(groups) do
		vim.api.nvim_set_hl(0, group, settings)
	end
	apply_ui_highlights(c)
	syntax.apply(palette.syntax)
end

local function apply_palette(palette)
	local nv = palette.neovim
	vim.o.background = palette.mode
	if type(nv) == "table" and nv.plugin == "rose-pine" then
		require("rose-pine").setup({
			variant = nv.variant or (palette.mode == "light" and "dawn" or "main"),
			dark_variant = "main",
			extend_background_behind_borders = true,
			styles = { transparency = palette.transparent },
		})
		vim.cmd.colorscheme("rose-pine")
	elseif type(nv) == "table" and nv.plugin == "catppuccin" then
		local flavour = nv.variant or (palette.mode == "light" and "latte" or "macchiato")
		require("catppuccin").setup({
			flavour = flavour,
			transparent_background = palette.transparent,
			integrations = {
				fidget = true,
				gitsigns = true,
				native_lsp = { enabled = true },
				notify = true,
				render_markdown = true,
				snacks = { enabled = true, indent_scope_color = "mauve" },
				todo_comments = true,
				treesitter = true,
				treesitter_context = true,
				which_key = true,
			},
		})
		vim.cmd.colorscheme("catppuccin-" .. flavour)
	elseif type(nv) == "table" and nv.plugin == "tokyonight" then
		local style = nv.variant or (palette.mode == "light" and "day" or "night")
		require("tokyonight").setup({
			style = style,
			transparent = palette.transparent,
		})
		vim.cmd.colorscheme("tokyonight-" .. style)
	elseif type(nv) == "table" and nv.plugin == "gruvbox" then
		require("gruvbox").setup({ transparent_mode = palette.transparent })
		vim.cmd.colorscheme("gruvbox")
	else
		apply_palette_colorscheme(palette)
	end
end

local function load_theme(dir)
	local palette = read_palette(dir)
	local override_path = dir .. "/neovim.lua"
	if uv.fs_stat(override_path) then
		local custom = assert(loadfile(override_path))()
		syntax.setup(palette.syntax)
		return custom
	end
	syntax.setup(palette.syntax, function()
		apply_ui_highlights(palette.colors)
	end)
	return {
		colors = palette.colors,
		spec = {
			name = "dotfiles-theme",
			dir = vim.fn.stdpath("config"),
			lazy = false,
			priority = 900,
			opts = {},
			config = function()
				apply_palette(palette)
			end,
		},
	}
end

local applied_dir = selected_dir()
local M = load_theme(applied_dir)

local function reload(force, retry)
	local ok, err = pcall(function()
		local dir = force and selected_dir() or uv.fs_realpath(link)
		if not dir then
			-- macOS can briefly reject a lookup racing even with an atomic rename.
			if retry then
				vim.defer_fn(function()
					reload(false)
				end, 10)
			end
			return
		end
		if not force and dir == applied_dir then
			return
		end
		local theme = load_theme(dir)
		theme.spec.config(nil, theme.spec.opts)
		M.colors, M.spec = theme.colors, theme.spec
		applied_dir = dir
		vim.api.nvim_exec_autocmds("User", { pattern = "DotThemeChanged", modeline = false })
	end)
	if not ok then
		vim.notify("Could not reload dotfiles theme: " .. tostring(err), vim.log.levels.WARN)
	end
end

function M.watch()
	vim.api.nvim_create_user_command("DotThemeReload", function()
		reload(true)
	end, { desc = "Reapply the selected dotfiles theme" })

	-- Watch the parent: the selection is a symlink that gets replaced.
	local watcher = assert(uv.new_fs_event())
	local pending = false
	local ok, err = watcher:start(vim.fs.dirname(link), {}, function(watch_err)
		-- macOS can coalesce directory changes and report a different filename.
		if watch_err or pending then
			return
		end
		pending = true
		vim.schedule(function()
			pending = false
			reload(false, true)
		end)
	end)
	if ok then
		vim.api.nvim_create_autocmd("VimLeavePre", {
			once = true,
			callback = function()
				watcher:close()
			end,
		})
	else
		watcher:close()
		vim.notify("Could not watch dotfiles theme: " .. tostring(err), vim.log.levels.WARN)
	end
	reload(false)
end

return M
