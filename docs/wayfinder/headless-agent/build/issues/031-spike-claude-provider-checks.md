# 031: Spike: Claude provider checks

**What to build:** Answer the open questions about driving the user's own signed-in Claude Code through the Agent SDK.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** HITL (provider sign-in: Claude Code signed in on the test Mac)

- [ ] Answer: Can the tool approval callback wait for hours without failing?
- [ ] Answer: Does resuming at a point on disk work?
- [ ] Answer: Does the defer hook work through the SDK?
- [ ] Answer: Do the user's plan credits cover SDK-launched Claude Code?
- [ ] Answer: What memory and CPU do five chats in parallel use?
- [ ] Findings written up and linked from the tickets they gate: 033 (Provider stand-ins).
- [ ] Merged to the private integration branch, tests green, type check and build pass.
