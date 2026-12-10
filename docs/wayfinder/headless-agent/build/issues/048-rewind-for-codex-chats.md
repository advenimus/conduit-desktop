# 048: Rewind for Codex chats

**What to build:** Owner decision D7: a session opened in a rewound part stays live and stays in the Open sessions list; the rewind marker in the chat lists the sessions opened in the hidden part that are still open, each with "Open in tab" and "Close". (decided by default on 2026-12-03 while the owner was away; the owner may revisit) Rewind works the same way in Codex chats, using Codex's non-destructive fork, never its destructive revert.

**Blocked by:** 046 (Codex chats saved and resumed), 047 (Rewind for Claude chats)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

**Findings:** spike 032, [findings/032-codex-provider-checks.md](../findings/032-codex-provider-checks.md) (`thread/fork` with `lastTurnId` verified, original keeps every turn; re-send the per-chat settings on the fork; a thread cannot be deleted while a fork points to it).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Integration (provider stand-ins): rewind forks the Codex conversation at the chosen turn and the hidden part stays reachable.
- [x] Same screens and rules as Claude rewind.
- [x] Merged to the private integration branch, tests green, type check and build pass.
