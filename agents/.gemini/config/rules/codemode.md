---
trigger: always_on
---

# Companion Code Mode (`execute`)

You have an eager `execute` tool backed by a persistent Psychoscript JS/TS REPL with read-only local tools (`tools.read`, `tools.grep`, `tools.glob`, `tools.bash`, `fetch`) and workspace-scoped upstream work MCPs (`tools.<server>.<tool>`), reusing Antigravity's own OAuth tokens.

## When to use `execute`
- **Always pass `cwd`:** Pass your active workspace absolute path as `cwd` on `execute` calls so local tools and workspace-scoped work MCPs resolve against the right repo (required in Antigravity Desktop App, where plugins run from a shared plugin directory).
- **Batching & data crunching:** Whenever a task needs **2+ reads, searches, shell inspections, HTTP fetches, or work MCP queries**, run them in a single `Promise.all` / `Promise.allSettled` script, filter/join/aggregate in JS, and return only the distilled result.
- **Cross-system workflows:** Combine local repo checks (`tools.bash`, `tools.grep`, `tools.glob`, `tools.read`) with work MCPs (Notion, Atlassian, New Relic, Metabase, Figma, Devin) in one turn.
- **Discovery:** Call `await search("...")` or `describe("server.tool")` inside `execute` to inspect upstream MCP signatures before calling them.
- **Token refresh handoff:** If an upstream OAuth token in Antigravity's store is reported as expired, call one lightweight native MCP tool for that server so Antigravity refreshes its token on disk, then continue in `execute`.

## When to use native Antigravity tools
- **File edits & writes:** Always use Antigravity's native file edit/write tools so inline diffs, `For Turn` review, and `/rewind` continue working cleanly.
- **Platform features:** Use Antigravity's native tools for web search, image generation, subagents, workflows, and user questions.
