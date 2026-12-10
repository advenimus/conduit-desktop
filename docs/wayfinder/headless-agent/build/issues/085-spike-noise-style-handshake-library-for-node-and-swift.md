# 085: Spike: Noise-style handshake library for Node and Swift

**What to build:** Pick a reviewed handshake library for both sides instead of hand-rolling one.

**Blocked by:** None (can start immediately)

**Status:** done (built and tested)

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

**Findings:** [findings/085-handshake-library.md](../findings/085-handshake-library.md), test vectors in [findings/085-vectors/](../findings/085-vectors/). Short answer: no audited Noise library exists for Node or Swift, and the ones that exist cannot talk to each other (BLAKE2b on Node, SHA-2 on Swift; Electron's crypto has neither ChaCha20 nor BLAKE2). Recommended: one fixed protocol, `Noise_IKpsk1_25519_AESGCM_SHA256`, as a small module on each side over platform crypto only (`node:crypto`, CryptoKit), held to the official Noise vectors. It gives strong forward secrecy for every chat message and a strict per-direction sequence counter. A Node host (in Electron 44 and in plain Node) and a Swift phone paired, reconnected and exchanged messages both ways through a forwarding relay; replays, a wrong secret, an expired offer and a removed phone were all refused.

- [x] Answer: Which Noise-style libraries exist for Node and Swift, and are they reviewed and maintained?
- [x] Answer: Do they give forward secrecy and work with replay protection by sequence counter?
- [x] Answer: Do the Node and Swift sides interoperate?
- [x] Findings written up and linked from the tickets they gate: 089 (Pair a remote from the host).
- [x] Merged to the private integration branch, tests green, type check and build pass.
