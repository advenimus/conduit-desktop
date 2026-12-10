# 088: Relay service

**What to build:** Decided by the owner on 2026-12-03: see D15 in the build README. A small relay service on the same server as the rest of the backend forwards opaque, end-to-end encrypted frames between a user's remote and host. It checks the user's session, re-checks it as sessions expire, and cannot read the frames.

**Blocked by:** 084 (Spike: lean relay check)

**Status:** done (built and tested)

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

**Findings:** [findings/084-lean-relay-check.md](../findings/084-lean-relay-check.md) ("What 088 must do"). Short answer: half a core and 256 MB hold about 1,000 busy streams; the code lives in a `relay/` folder next to `appwrite/` with its own package, Dockerfile and tests (owner decision 2026-12-03; real addresses, proxy and monitoring config and keys stay private); check the JWT with `GET /v1/account` on upgrade, close at expiry unless refreshed, re-check to catch revoked sessions; cap concurrent Appwrite calls (8 to 16) and cache the plan check per user, or a reconnect storm takes Appwrite down; pause the sender when the reader's buffer passes 1 MiB; ping every 30 s; a health endpoint that does not depend on Appwrite; clients reconnect with full-jitter backoff.

**Findings:** [findings/085-handshake-library.md](../findings/085-handshake-library.md) ("What tickets 088 to 092 must do"). Short answer: forward binary frames of up to 65,544 bytes unchanged and never log a body; route by account, host and link id; refuse removed links; rate-limit handshake starts (frame type 1), because the first handshake message can be replayed; keep no frames across connections.

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Server: no valid session, no connection; an expired session is re-checked; frames pass unchanged between one user's remote and host and never cross users.
- [x] Unit: the desktop side reconnects after a dropped link.
- [x] Merged to the private integration branch, tests green, type check and build pass.
