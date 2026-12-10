# 036a: Chats start their tool server without Node.js

**What to build:** Conduit's MCP server starts for every user, with or without Node.js installed, and from an app opened from Finder or the Dock. Found while building 036 and 044: a Claude chat and a Codex chat each told the user's program to start Conduit's MCP server with `command: 'node'`, copied from the old engine and the terminal agents' `.mcp.json`. Claude Code and Codex start that server with the PATH Conduit gives them, which for an app opened from Finder is `/usr/bin:/bin:/usr/sbin:/sbin`, and many users have no Node.js at all, so the chat would run without Conduit's tools. Root cause: there was no single answer to "how does a program start Conduit's MCP server"; each place wrote `node` plus the script path, and `node` is not something Conduit ships. One small module now gives that answer, Conduit's own executable run as Node (`ELECTRON_RUN_AS_NODE=1`) on the bundled `mcp/dist/index.js`, and every place that tells a program how to start the server uses it. The Electron `runAsNode` fuse stays on, as it already was; this change does not turn on anything new, but it is now a second reason the fuse must stay on until a separate helper exists (see the trade-off below). It stays on the private integration branch until the whole rework ships.

**Blocked by:** 036 (Tracer: a Claude chat streams a reply), 044 (Codex chats stream a reply)

**Status:** done; owner or hardware step left: Windows and Linux packaged build runs

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

Every place Conduit tells a program to start its MCP server (searched for `command: 'node'`, `-- node`, `"command": "node"`, `command = "node"`, `mcp/dist`, `getMcpServerPath`, `mcpServerPath`, `ELECTRON_RUN_AS_NODE` across `electron/`, `src/`, `mcp/src/`, `scripts/`, `electron-builder.yml`, `README.md` and `docs/`):

| Place | Who starts the server | Before |
|---|---|---|
| `electron/services/chats/claude-chat-factory.ts` | the user's Claude Code, in a Claude chat | `node` |
| `electron/services/ai/engines/codex-engine.ts` (`appCodexChats`) | the user's Codex app-server, in a Codex chat | `node` |
| `electron/services/ai/cli-harnesses.ts` `.mcp.json` and `.codex/config.toml` (written by `ipc/engine.ts`, `ipc/terminal.ts`, `mcp-migration.ts` `refreshAgentMcpConfigs`) | Claude Code and Codex in CLI agent terminals | `node` |
| `electron/services/ai/instructions.ts` (`CLAUDE.md` and `AGENTS.md` fallback commands, written by `agent-instructions.ts`) | the agent, if its config is rejected | `node` |
| `electron/services/mcp-migration.ts` (Conduit's entry in `~/.claude.json`) | the user's Claude Code anywhere | `node` |
| MCP setup dialog (`src/lib/ai-harnesses.ts`, `mcpCommands.ts`, `McpSetupDialog.tsx`, IPC `engine_get_mcp_path`) and the unused twin in `cli-harnesses.ts` | the user, by hand | `node` |
| `scripts/install-mcp.sh`, `README.md` MCP Quick Start, `mcp/src/index.ts` help text | the user, by hand | `node` (and the outdated `claude config add mcp`) |
| Live harness `scripts/verify/lib/mcp.mjs` | the harness itself, as an outside program | the harness's own node: left as is, it is an outside program's own choice |
| `scripts/verify/suites/smoke.mjs` `provider-stand-ins` | nothing: the recorded Claude stand-in never starts it | left as is |

Trade-off on the `runAsNode` fuse (`docs/AUTO_UNLOCK.md` 6.0, owner decision 10.9). Options weighed:

- Find a `node` on the machine (as the install check finds `claude`): fails for every user without Node.js. Ruled out.
- Electron `utilityProcess`, or an in-process server: Claude Code and Codex start the server themselves, so Conduit cannot hand them a utility process. An in-process server (the Agent SDK's `sdk` type, or a local HTTP endpoint for Codex) would cover chats only, not terminal agents, the setup dialog or outside agents. Ruled out for this ticket.
- Conduit's own executable run as Node: works for every user, needs nothing new installed, and runs the server on the Node version Conduit ships and tests. Needs `runAsNode` on, which it already was. Chosen.
- Turning `runAsNode` off closes the gap where another program runs Conduit's signed binary as Node and reads the secret store with no prompt. It would need another program to run `mcp/dist`: a small separately signed helper (for example a Node single executable built from the MCP server, with its own code identity that the Keychain item does not trust), or a bundled Node runtime with its own signature, plus every place above pointed at it and a packaged build run on each OS. Not done here; the fuse is unchanged.

- [x] Before any fix: a test shows a Claude chat's tool server does not start with no Node.js on the PATH Claude Code gets (`claude-chat-factory.test.ts`, red with `spawnSync node ENOENT`), and the same for a Codex chat (`codex-engine.test.ts`).
- [x] Before any fix: reproduced on a packaged folder build (`electron-builder --mac --dir`, not signed with an identity or published; a scratch copy ad-hoc signed with the hardened runtime and the app's entitlements so it runs on Apple Silicon) with `PATH=/usr/bin:/bin:/usr/sbin:/sbin`: `node .../Resources/mcp/dist/index.js` does not start (`spawn node ENOENT`); `ELECTRON_RUN_AS_NODE=1 .../MacOS/Conduit .../Resources/mcp/dist/index.js` completes an MCP handshake and lists 75 tools. The packaged build's fuses read `RunAsNode is Enabled`.
- [x] Unit: Claude and Codex chats hand their program a server that starts with no Node.js on the PATH.
- [x] Unit: terminal agents' `.mcp.json` and `.codex/config.toml` run Conduit's own program with `ELECTRON_RUN_AS_NODE`, and start with no Node.js on the PATH; Windows paths are escaped.
- [x] Unit: the `CLAUDE.md` and `AGENTS.md` fallback setup uses Conduit's own program; the setup dialog shows it and matches the main process's command; Conduit's entry in `~/.claude.json` is rewritten from another build (old `node` form or another build's program) to this build, and left alone when it already points at this build.
- [x] One module (`electron/services/ai/conduit-mcp-launch.ts`) says how the server starts; every place above uses it.
- [x] Live suite `chats`: `send-and-reply` and `codex-reply` start the exact server config the app handed the Claude and Codex stand-ins with no Node.js on the PATH, and it connects to the app and lists its tools. `smoke` and `external-agents` still pass.
- [x] `runAsNode` stays on, and `electron-builder.yml` and `docs/AUTO_UNLOCK.md` 6.0 say why and what turning it off would need.
- [ ] Windows and Linux packaged builds: not run (the live harness runs on macOS only). The old Claude Code engine ran `process.execPath` with `ELECTRON_RUN_AS_NODE` in packaged builds on every OS, so this is expected to work there.
- [x] Nothing from this ticket goes to a public branch.
- [x] Merged to the private integration branch, tests green, type check and build pass.


**Note (2026-12-09):** the "`runAsNode` stays on" and `ELECTRON_RUN_AS_NODE` parts of this ticket were replaced on purpose on 2026-12-03 by ticket 102: the app no longer runs as plain Node, and chats start their tool server through the agent helper.