# 047: Rewind for Claude chats

**What to build:** Design decision needed from the owner first: What to show for a session opened in a rewound part: it stays live, but its session card is gone from the chat. (Decision D7 in the build README.) Rewind on one of your own messages. First the app lists what the agent did after that point that cannot be undone. Then the chat goes back, your old text returns to the box, and the part rewound past is kept as a hidden part behind a marker you can reopen. An optional box closes sessions opened after that point.

**Blocked by:** 040 (Chats saved encrypted on the host)

**Status:** needs-owner-decision

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

**Findings:** spike 031, [findings/031-claude-provider-checks.md](../findings/031-claude-provider-checks.md) (`forkSession({ upToMessageId })` keeps the original and gives new message ids; `resumeSessionAt` without a fork moves the same session onto the new branch).

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Integration (provider stand-ins): rewind forks the conversation at the chosen message and resumes the new branch.
- [ ] Unit: the list of what cannot be undone is complete; old text returns to the box; every hidden part is kept and reachable from its marker; the close-sessions box is unticked by default and closes only sessions opened after that point.
- [ ] Live suite `chats`: rewind branch.
- [ ] Rewind never undoes anything on a server, desktop, website or in a vault; it only changes what the agent remembers.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
