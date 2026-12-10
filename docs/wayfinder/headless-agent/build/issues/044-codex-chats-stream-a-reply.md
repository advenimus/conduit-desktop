# 044: Codex chats stream a reply

**What to build:** Owner decision D4: Conduit supports the Claude Code and Codex versions the provider stand-ins were recorded against (Claude Code 2.1.335 with Agent SDK 0.3.335; Codex 0.173.0). On a version older than the oldest tested one it refuses to start a chat, with a plain message naming the version needed and how to update. On a newer, untested version it starts the chat and shows a quiet note once. Settings, AI shows each program's version against the tested one. (decided by default on 2026-12-03 while the owner was away; the owner may revisit) Conduit finds the user's own Codex, checks its version, and runs one app-server that serves many chats. Each chat is attached to Conduit's tools under a name that cannot collide with the user's own entry, and the reply streams into the middle pane.

**Blocked by:** 033 (Provider stand-ins), 034 (Live suite skeleton: chats), 035 (Claude install check and sign-in method)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

**Findings:** spike 032, [findings/032-codex-provider-checks.md](../findings/032-codex-provider-checks.md) (one app-server serves parallel chats; the exact per-chat settings that remove the shell and cancel the user's config, re-sent on resume and fork; check the `thread/start` reply; `tool_timeout_sec` default is 300 s; sign-in check through `account/read`; the user already has an MCP entry named `conduit`).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Integration (provider stand-ins): one app-server serves two chats at once; Conduit's tools are attached per chat and re-sent on resume and fork; the user's own config is ignored; the tool timeout is set explicitly; built-in shell tools are removed as the spike found possible.
- [x] Unit: install and version check for Codex with install help when none is found.
- [x] Live suite `chats`: a Codex chat replies.
- [x] Conduit never writes into the user's project config, unlike today's terminal Codex.
- [x] Conduit never shows an OpenAI login screen and never touches provider credentials.
- [x] Merged to the private integration branch, tests green, type check and build pass.
