# 033: Provider stand-ins

**What to build:** Recorded Claude and Codex streams, stamped with the program version, replayed by a fake program, so daily tests never need a real provider. A changed stream shape fails loudly.

**Blocked by:** 031 (Spike: Claude provider checks), 032 (Spike: Codex provider checks)

**Status:** ready-for-agent

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** HITL (provider sign-in to record the streams)

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: the fake program replays a recorded Claude stream and a recorded Codex stream; a changed shape or a version stamp mismatch fails loudly.
- [ ] Recordings cover approvals per mode, resume, fork rewind, and a process dying mid-approval.
- [ ] How to re-record when a provider updates is written down.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
