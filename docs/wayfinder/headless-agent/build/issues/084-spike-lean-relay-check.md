# 084: Spike: lean relay check

**What to build:** Measure a lean relay on a server sized like production before building it.

**Blocked by:** None (can start immediately)

**Status:** done; owner or hardware step left: relay run on a production-sized server

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** HITL (a server sized like production)

- [x] Answer: Does a lean relay hold about 50 streams on a production-sized server? Yes, with large headroom (about 1,000 streams on half a core); what breaks first is Appwrite during a reconnect storm unless the relay caps its session checks. Measured on this Mac at an assumed size; the real server size is an open owner question.
- [x] Answer: What Appwrite version does production run? 2.3.0 per the repo docs (not checked live).
- [x] Findings written up and linked from the tickets they gate: 088 (Relay service).

**Findings:** [findings/084-lean-relay-check.md](../findings/084-lean-relay-check.md).
- [x] Merged to the private integration branch, tests green, type check and build pass.
