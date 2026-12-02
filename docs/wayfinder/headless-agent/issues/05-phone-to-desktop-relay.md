# Phone to desktop relay

Type: research
Status: resolved
Blocked by: none

## Question

Can Conduit's self-hosted Appwrite (Realtime plus the `api` function in `appwrite/src/api/`) carry an end-to-end encrypted, two-way chat stream between a paired phone and desktop, working from anywhere?

- Realtime and function limits: message size, messages per second, connection count, and any per-project caps on the self-hosted version in use.
- Ordering, duplicate delivery, and presence (does the phone know the desktop is online?).
- Offline queueing: what happens to messages and approval requests sent while one side is offline; how long they can wait; where they would be stored.
- Reconnect behavior on mobile networks and iOS backgrounding.
- Encryption: can the existing per-device X25519 keys (`user_public_keys`) and the `device_auth_requests` approval flow be reused for pairing and for encrypting the stream? What would be new (session keys, replay protection, key rotation)?
- Push: how would a self-hosted Appwrite send APNs pushes (Appwrite Messaging provider, direct APNs from the function, token versus certificate auth), and what does it need configured?

Name the current files and tables involved, and list what would need to be added. Cite Appwrite docs and source for the version deployed.

## Answer

**Recommendation.** Version one carries the chat as table rows plus Realtime, behind a small transport interface. Batch output every 500 to 1000 ms. If rows prove too slow, add a small WebSocket relay beside Appwrite. Use new per-device keys, QR pairing and a Noise-style handshake. Push through Appwrite Messaging with generic text only. Run a speed spike first.

Key findings:

- Realtime is one-way. Every message is an `api` function call that writes a row. No replay and no ordering promise, so use a `seq` number, backfill on reconnect and an expiry.
- Limits at 2.3.0: 64,000-byte inbound frames, 32 inbound messages per minute per connection, 30 s function timeout.
- Presence: a heartbeat row (30 s, 90 s expiry), like device leases.
- `user_public_keys` holds one key per user copied to every device, not one per device. The server keeps a backup under a 42-bit passphrase. Do not reuse it.
- The 2.3.0 push adapter cannot set `mutable-content`, so no on-device decryption.
- iOS has no push setup. The Claude engine has no approvals yet.
- Local stack is 2.3.0; latest is 2.7.5.
- Spike gate: switch to the relay if p95 delivery is over about 1 s or function calls degrade.

Not verified:

- All latency numbers; event ordering.
- The production Appwrite version.
- iOS Realtime after backgrounding; presence support by version.
- Function key Messaging scopes; Apple's token rule under bursts.
- Noise libraries.

Findings: branch `research/phone-to-desktop-relay`, file `docs/research/phone-to-desktop-relay.md` (local branch, not pushed).
