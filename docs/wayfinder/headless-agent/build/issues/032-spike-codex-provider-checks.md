# 032: Spike: Codex provider checks

**What to build:** Answer the open questions about driving the user's own signed-in Codex through its app-server.

**Blocked by:** None (can start immediately)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** HITL (provider sign-in: Codex signed in on the test Mac)

**Findings:** [findings/032-codex-provider-checks.md](../findings/032-codex-provider-checks.md), recordings in [findings/032-streams/](../findings/032-streams/). Short answer: parallel turns work; the shell can be removed per chat (`apply_patch` stays but always asks); the user's config cannot be ignored with one switch, so every chat overrides what matters; the default tool timeout is 300 s; five chats use about 480 MB. The test Mac's Codex login had expired, so model replies came from a local stand-in; real-provider checks are still open.

- [x] Answer: Do parallel turns work on one app-server?
- [x] Answer: Can the built-in shell tools be removed?
- [x] Answer: Can the user's own config be ignored for Conduit's threads?
- [x] Answer: What is the real tool timeout (docs say 60 s, source says 300 s)?
- [x] Answer: What memory and CPU do five chats in parallel use?
- [x] Findings written up and linked from the tickets they gate: 033 (Provider stand-ins).
- [x] Merged to the private integration branch, tests green, type check and build pass.
