# 053: Terminal chats

**What to build:** Owner decision D9: terminal chats work with "Allow external agents" off, because Conduit starts them itself and gives them its own session token; they are still treated as external agents, under the external agent approval mode. (decided by default on 2026-12-03 while the owner was away; the owner may revisit) Any chat can be started as a terminal chat that runs Claude Code or Codex in a terminal pane. It is offered when a native chat cannot start. It goes through the external agent approval mode. The "Allow external agents" switch applies to it as the owner decides. It shows a strip of what it lacks and has "Open as a normal chat". It is not saved and cannot be rewound.

**Blocked by:** 007 (The "Allow external agents" switch), 008 (External agent approval mode and tool classes), 036 (Tracer: a Claude chat streams a reply)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Integration (provider stand-ins): a terminal chat's tool calls go through the external agent approval mode and its questions pop up over the window.
- [x] Live suite `external-agents`: a terminal chat is gated like an external agent, and with the switch off it behaves as the decision says.
- [x] Settings and the terminal chat's strip say plainly whether terminal chats need the switch on.
- [x] Only Claude and Codex are offered.
- [x] No session cards in a terminal chat.
- [x] Merged to the private integration branch, tests green, type check and build pass.
