# 088: Relay service

**What to build:** Design decision needed from the owner first: How the relay service is deployed and monitored, and whether pairing records and presence use backend tables. (Decision D15 in the build README.) A small relay service on the same server as the rest of the backend forwards opaque, end-to-end encrypted frames between a user's remote and host. It checks the user's session, re-checks it as sessions expire, and cannot read the frames.

**Blocked by:** 084 (Spike: lean relay check)

**Status:** needs-owner-decision

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Server: no valid session, no connection; an expired session is re-checked; frames pass unchanged between one user's remote and host and never cross users.
- [ ] Unit: the desktop side reconnects after a dropped link.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
