# 042: Chat list

**What to build:** The chat list groups chats into Working now, Pinned, Today, Yesterday, Earlier and Archived. Chats can be pinned and archived, and a setting auto-deletes chats older than a chosen time.

**Blocked by:** 040 (Chats saved encrypted on the host)

**Status:** ready-for-agent

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit (fake clock): each chat lands in the right group; pin and archive move it; auto-delete removes only chats older than the chosen time.
- [ ] Working now holds chats that need the user, are running, or are paused.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
