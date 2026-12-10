# 036: Tracer: a Claude chat streams a reply

**What to build:** The first end-to-end chat: the user sends a message and the agent's reply streams into the middle pane. The agent can use Conduit's tools only.

**Blocked by:** 034 (Live suite skeleton: chats), 035 (Claude install check and sign-in method)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

**Findings:** spike 031, [findings/031-claude-provider-checks.md](../findings/031-claude-provider-checks.md) (`settingSources: []` and `tools: []` still let the user's claude.ai connectors load; also pass `strictMcpConfig: true` and `settings: { disableClaudeAiConnectors: true }`).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Integration (provider stand-ins): a sent message gets a streamed reply in order; the agent's tool list holds only Conduit's tools, with no built-in tools and no user settings loaded.
- [x] Live suite `chats`: send a message and see the reply.
- [x] One provider process per chat.
- [x] The chat is the first tab in the middle pane.
- [x] Merged to the private integration branch, tests green, type check and build pass.
