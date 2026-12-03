# 102: The app cannot run as plain Node; the agent helper is its own signed program

**What to build:** Decided by the owner on 2026-12-03 (D19 in the build README). The Conduit program can no longer be started in plain Node mode by another program, so nothing outside Conduit can borrow its identity to read Conduit's Keychain item (finding 061). The agent helper (the MCP server) ships as its own small program, signed on its own, and every place that launches it today with the Conduit program plus `ELECTRON_RUN_AS_NODE` launches the helper instead: native chats (Claude and Codex), terminal chats, outside agents' config, and the dev build. The helper never gets Conduit's Keychain access.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Tests written first
- [ ] Packaged macOS build: the Conduit program refuses to run as Node (fuse off), checked on the built app
- [ ] The helper is built for macOS, Windows and Linux in the packaging scripts; on macOS it is signed and its signature is checked in the build; Windows and Linux are built and unit tested here and checked on the owner's VMs with the beta
- [ ] Every launch path uses the helper; a guard test fails if any code launches the Conduit program as Node
- [ ] The helper cannot read Conduit's Keychain item (checked on a packaged macOS build, per finding 061's checklist)
- [ ] Live suites `mcp chats external-agents smoke` pass; dev builds still work
