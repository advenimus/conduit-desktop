# 050: Sessions belong to one chat

**What to build:** A session belongs to one chat at a time. Two chats that need the same asset each open their own session; an asset that allows one connection makes the second chat wait and say so. Archiving or deleting a chat closes its sessions, and sessions close after 30 minutes idle. A taken-over session becomes a manual session.

**Blocked by:** 042 (Chat list), 049 (Session cards, Take over, Hand back)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit (fake clock): two chats get separate sessions; the single-connection case waits and says so; archive and delete close the chat's sessions; idle close at 30 minutes once the agent is done; a taken-over session becomes manual and stays open.
- [x] The session record now holds the owning chat.
- [x] Merged to the private integration branch, tests green, type check and build pass.
