# 053: Terminal chats

**What to build:** Design decision needed from the owner first: Whether terminal chats need "Allow external agents" on, or work with it off because Conduit starts them itself. (Decision D9 in the build README.) Any chat can be started as a terminal chat that runs Claude Code or Codex in a terminal pane. It is offered when a native chat cannot start. It goes through the external agent approval mode. The "Allow external agents" switch applies to it as the owner decides. It shows a strip of what it lacks and has "Open as a normal chat". It is not saved and cannot be rewound.

**Blocked by:** 007 (The "Allow external agents" switch), 008 (External agent approval mode and tool classes), 036 (Tracer: a Claude chat streams a reply)

**Status:** needs-owner-decision

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Integration (provider stand-ins): a terminal chat's tool calls go through the external agent approval mode and its questions pop up over the window.
- [ ] Live suite `external-agents`: a terminal chat is gated like an external agent, and with the switch off it behaves as the decision says.
- [ ] Settings and the terminal chat's strip say plainly whether terminal chats need the switch on.
- [ ] Only Claude and Codex are offered.
- [ ] No session cards in a terminal chat.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
