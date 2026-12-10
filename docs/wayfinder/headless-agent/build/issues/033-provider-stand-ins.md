# 033: Provider stand-ins

**What to build:** Recorded Claude and Codex streams, stamped with the program version, replayed by a fake program, so daily tests never need a real provider. A changed stream shape fails loudly.

**Blocked by:** 031 (Spike: Claude provider checks), 032 (Spike: Codex provider checks)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** HITL (provider sign-in to record the streams)

**Findings:** spike 032, [findings/032-codex-provider-checks.md](../findings/032-codex-provider-checks.md) (Codex recordings in [findings/032-streams/](../findings/032-streams/) with a version header; how they were made with a local stand-in model and how to re-record; only `signed-out` comes from the real provider).
**Findings:** spike 031, [findings/031-claude-provider-checks.md](../findings/031-claude-provider-checks.md); streams to replay in [findings/031-streams/](../findings/031-streams/) (format, what was scrubbed, and how to re-record are in the findings).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: the fake program replays a recorded Claude stream and a recorded Codex stream; a changed shape or a version stamp mismatch fails loudly.
- [x] Recordings cover approvals per mode, resume, fork rewind, and a process dying mid-approval.
- [x] How to re-record when a provider updates is written down.
- [x] Merged to the private integration branch, tests green, type check and build pass.
