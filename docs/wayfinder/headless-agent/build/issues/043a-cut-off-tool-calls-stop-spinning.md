# 043a: Cut-off tool calls stop spinning

**What to build:** A tool call whose result never came shows "Did not finish" with a stop icon once the reply or chat it belongs to has ended, never as running. That covers a reply that ended (Claude's turn end, and a Codex turn that was `interrupted`, which reads as a done turn), a chat that was closed or whose provider process ended, a quit or crash (saved, paused and ended chats), and a part hidden by a rewind or left behind by a switch back. A call keeps spinning only while the chat is open here and its reply is live. Found while building 043: the transcript reducer set a call to running at `tool_call` and only `tool_result` ever changed it, while `turn_ended`, `ended`, `rewound` and `switched_back` only cleared the transcript's `running` flag, and a saved chat no longer running here was marked ended without going through the reducer at all; so every call cut short spun forever (present since 040). Nothing saved changes; only how a chat reads its record. It stays on the private integration branch until the whole rework ships.

**Blocked by:** 043 (Restart recovery)

**Status:** built; gap being closed (2026-12-09)

**Left:** a test that an event with no effect returns the same transcript.

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Before any fix: a reducer test shows a call with no result still running after its reply ended, and fails for that reason.
- [ ] Unit, at the reducer (`applyChatEvent`): a call with no result reads cut off after `turn_ended` (done or error), after a Codex `interrupted` turn, after `ended` (with its question taken down), inside a rewound part and in the part a switch back leaves behind; a call stays running while its reply is live, and a result that comes still marks it done or error; an event that changes nothing returns the same transcript. Left: the identity check (an event that changes nothing returns the same transcript) has no test yet.
- [x] Unit, in the Chat tab: a reopened saved chat that Conduit closed mid-reply (paused) shows the waiting call as "Did not finish" and no spinner; a saved chat still running here keeps its call spinning.
- [x] The rewind dialog still says a cut-off call "may not have finished".
- [x] The saved record is unchanged: no new event, no rewrite of old files.
- [x] Live suite `chats`, scenario `smoke`, still passes.
- [x] The features doc says how a cut-off call reads.
- [x] Merged to the private integration branch, tests green, type check and build pass.
