# 007: The "Allow external agents" switch

**What to build:** One setting, "Allow external agents", off by default. While it is off, nothing outside Conduit can connect to Conduit's tools: every connection from outside Conduit is refused with a clear message that says where to turn the switch on. While it is on, any program running as the user on that computer can connect, as today, and acts under the single external agent approval mode. There is no per-program approval, no list of programs and no program identification on any OS (owner decision, 2026-12-02). Agents Conduit starts itself carry a per-session token given through an environment variable, so they are never counted as outside Conduit. Today's in-app terminal chat gets that token too, so it keeps working with the switch off until the terminal chats ticket (053) applies the owner's decision on terminal chats. After the update, current users see a notice once: external agents are now off, and here is where to turn them on.

**Blocked by:** 004 (Prefactor: one approval queue with no timeout), 005 (Live suite skeletons: approvals and external-agents)

**Status:** done; owner or hardware step left: Windows named-pipe check, run under 075

**Phase:** Phase 1: Secret rule fix and external agent approval

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: the switch starts off on a fresh install and after the update; with it off, every call from a connection without a valid session token is refused before any tool runs, and the refusal message names where to turn the switch on; with it on, the same calls pass to the approval check; a call with a valid session token passes with the switch off; a missing, wrong or expired token counts as outside Conduit; turning the switch off refuses the next call from a connection already open.
- [x] Live suite `external-agents`: with the switch off, a test external program is refused and sees the message; after turning it on in settings, the same program connects; turning it off again refuses it.
- [x] The setting shows in settings with one plain line: while on, any program running as you on this computer can use Conduit's tools under the external agent approval mode.
- [x] Current users see the update notice once after the update, with a link to the setting.
- [ ] On Windows, the named pipe is created so only the current user can connect (the real-machine check is in 075, Windows and Linux running without a window).
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (the "Allow external agents" switch and the session token check) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
