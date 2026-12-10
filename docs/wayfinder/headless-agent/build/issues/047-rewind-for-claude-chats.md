# 047: Rewind for Claude chats

**What to build:** Owner decision D7: a session opened in a rewound part stays live and stays in the Open sessions list; the rewind marker in the chat lists the sessions opened in the hidden part that are still open, each with "Open in tab" and "Close". (decided by default on 2026-12-03 while the owner was away; the owner may revisit) Rewind on one of your own messages. First the app lists what the agent did after that point that cannot be undone. Then the chat goes back, your old text returns to the box, and the part rewound past is kept as a hidden part behind a marker you can reopen. An optional box closes sessions opened after that point.

**Blocked by:** 040 (Chats saved encrypted on the host)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

**Findings:** spike 031, [findings/031-claude-provider-checks.md](../findings/031-claude-provider-checks.md) (`forkSession({ upToMessageId })` keeps the original and gives new message ids; `resumeSessionAt` without a fork moves the same session onto the new branch).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Integration (provider stand-ins): rewind forks the conversation at the chosen message and resumes the new branch.
- [x] Unit: the list of what cannot be undone is complete; old text returns to the box; every hidden part is kept and reachable from its marker; the close-sessions box is unticked by default and closes only sessions opened after that point.
- [x] Live suite `chats`: rewind branch.
- [x] Rewind never undoes anything on a server, desktop, website or in a vault; it only changes what the agent remembers.
- [x] Merged to the private integration branch, tests green, type check and build pass.
