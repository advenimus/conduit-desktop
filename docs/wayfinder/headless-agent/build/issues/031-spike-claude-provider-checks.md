# 031: Spike: Claude provider checks

**What to build:** Answer the open questions about driving the user's own signed-in Claude Code through the Agent SDK.

**Blocked by:** None (can start immediately)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** HITL (provider sign-in: Claude Code signed in on the test Mac)

**Findings:** [findings/031-claude-provider-checks.md](../findings/031-claude-provider-checks.md), recorded streams in [findings/031-streams/](../findings/031-streams/). Short answer: all five work; use `canUseTool` for the wait and `forkSession` for rewind, do not build on `defer`; `settingSources: []` and `tools: []` do not stop the user's claude.ai connectors, so also set `strictMcpConfig` and `disableClaudeAiConnectors`.

- [x] Answer: Can the tool approval callback wait for hours without failing?
- [x] Answer: Does resuming at a point on disk work?
- [x] Answer: Does the defer hook work through the SDK?
- [x] Answer: Do the user's plan credits cover SDK-launched Claude Code?
- [x] Answer: What memory and CPU do five chats in parallel use?
- [x] Findings written up and linked from the tickets they gate: 033 (Provider stand-ins).
- [x] Merged to the private integration branch, tests green, type check and build pass.
