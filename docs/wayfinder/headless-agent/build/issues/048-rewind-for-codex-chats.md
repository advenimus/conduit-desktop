# 048: Rewind for Codex chats

**What to build:** Design decision needed from the owner first: What to show for a session opened in a rewound part: it stays live, but its session card is gone from the chat. (Decision D7 in the build README.) Rewind works the same way in Codex chats, using Codex's non-destructive fork, never its destructive revert.

**Blocked by:** 046 (Codex chats saved and resumed), 047 (Rewind for Claude chats)

**Status:** needs-owner-decision

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

**Findings:** spike 032, [findings/032-codex-provider-checks.md](../findings/032-codex-provider-checks.md) (`thread/fork` with `lastTurnId` verified, original keeps every turn; re-send the per-chat settings on the fork; a thread cannot be deleted while a fork points to it).

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Integration (provider stand-ins): rewind forks the Codex conversation at the chosen turn and the hidden part stays reachable.
- [ ] Same screens and rules as Claude rewind.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
