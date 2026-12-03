# 085 findings: Noise-style handshake library for Node and Swift

Spike for ticket [085](../issues/085-spike-noise-style-handshake-library-for-node-and-swift.md). Gates [089](../issues/089-pair-a-remote-from-the-host.md), and shapes [088](../issues/088-relay-service.md), [090](../issues/090-pair-from-the-phone.md), [091](../issues/091-list-and-remove-remotes.md) and [092](../issues/092-host-side-of-the-remote-chat-link.md). Test vectors are in [085-vectors/](085-vectors/).

## Recommendation

**Do not add a Noise library on either side. Build one fixed Noise protocol, `Noise_IKpsk1_25519_AESGCM_SHA256`, as a small module on each side, using only the platform's own crypto: `node:crypto` in the Electron main process, CryptoKit on iOS. Hold both modules to the official Noise test vectors and to the cross-language vector checked in here.**

Why:

- **No reviewed library exists on either side.** No Noise library for Node or Swift that was found has had an independent audit. The one mature Swift option calls itself a proof of concept. Verified (read each library's source and README, see Q1).
- **The libraries that do exist cannot talk to each other.** The most used Node library (`noise-handshake`) only speaks BLAKE2b. The only maintained Swift library (`swift-noise`) only speaks SHA-2. CryptoKit has no BLAKE2. Verified (source).
- **Electron's crypto is narrower than Node's.** In the Electron 44 main process (BoringSSL), `node:crypto` has no ChaCha20-Poly1305 and no BLAKE2b. It does have X25519, AES-256-GCM, SHA-256 and HMAC. So the only Noise suite both sides can run on platform crypto alone is `25519_AESGCM_SHA256`. Verified (ran in Electron 44.4.5, see "How this was checked").
- **The work is small and fully checkable.** The protocol is Noise, which is designed and analysed; nothing new is designed here. Each side is about 300 lines. The official vectors fix every key, so they check every byte of every handshake and transport message. Three independent implementations (the Node module, the CryptoKit module and the third-party `swift-noise`) produce identical bytes for the Conduit vector. Verified (run).
- **No new dependency** in the desktop app, the iOS app or the relay. Licence questions go away.

This departs from the ticket's wording ("pick a reviewed library instead of hand-rolling one"), because no reviewed library exists to pick. What is hand-written is the Noise state machine, not a protocol design, and the official vectors pin it down. The owner may prefer a library anyway; the second choice is in Q1.

Pattern choice in one line: **the phone is the initiator and learns the host's key from the QR code, so `IK` fits; the `psk1` modifier mixes in a secret so the host can refuse a wrong secret at the first message, before it replies.** The same protocol name serves pairing (secret from the QR code) and every reconnect (a per-link secret handed over at pairing).

## How this was checked

- Machine: this Mac, macOS 27.2 arm64, Xcode 27.2, Swift 6.4.2, Node 22.23.2, and Electron 44.4.5 (Node 24.21.0, BoringSSL) run as Node from the integration checkout's `node_modules`.
- Library sources were downloaded and read at these versions: `noise-handshake` 4.2.1 (Holepunch), `noise-protocol` 3.0.2, `@libp2p/noise` 17.0.9 (formerly `@chainsafe/libp2p-noise` 17.0.0), `@lukeburns/clatterjs` 1.0.0, `swift-noise` 0.1.1 (swift-libp2p), `torann` 0.3.2, `trancee/noise-protocol` 2.0.2, `snow` 0.10.3 (Rust). The Noise specification read is revision 34.
- Throwaway code, outside both repos, in the session scratch folder `hs085/`: `node/noise.mjs` and `node/link.mjs` (Node module), `swift/Sources/NoiseLite/` (CryptoKit module), `node/relay.mjs` (stand-in relay that only forwards frames), `node/host.mjs` (stand-in host), `swift/Sources/phone/` (stand-in phone), `swiftnoise-check/` (`swift-noise` as an independent oracle), `run-interop.sh`, and the run log `interop.log`. None of it is in the repo.
- Nothing was added to the desktop app, the iOS app or the relay. The iOS repo was read only. No Keychain item was left behind (the one probe failed before writing, see Q5).

## Q1. Which Noise-style libraries exist for Node and Swift, and are they reviewed and maintained?

| Library | Side | Suites | Patterns | Maintained | Reviewed | Licence | Fits? |
|---|---|---|---|---|---|---|---|
| `noise-handshake` 4.2.1 (Holepunch) | Node | 25519, ChaChaPoly, **BLAKE2b only** | NN, XX, IK, XK, psk0 only | Yes, release 2026-11-09, about 84,000 downloads a week | No audit found | Apache-2.0 | No: BLAKE2b has no CryptoKit match; needs `sodium-native` (a native addon) in Electron; nonce written as 32 bits, not the 64 the spec says |
| `noise-protocol` 3.0.2 | Node | BLAKE2b only | many | Last release 2023-01-12 | No | ISC | No: stale, BLAKE2b only, native addon |
| `@libp2p/noise` 17.0.9 | Node | SHA256, ChaChaPoly | XX only | Yes | No audit found | Apache-2.0 or MIT | No: exposes only a libp2p connection encrypter with libp2p identity payloads; 1.4 MB with 13 dependencies |
| `@lukeburns/clatterjs` 1.0.0 | Node | noble-based, post-quantum focus | many | One author, one release | No | MIT | No: single author, version 1.0.0, pulls post-quantum code |
| `swift-noise` 0.1.1 (swift-libp2p) | Swift | 25519, ChaChaPoly or AESGCM, SHA256/384/512 (no BLAKE2) | all 15 fundamental, psk0 to psk3 | Yes, last push 2026-08-08; 4 stars | No. README: "This code is very much a proof of concept" | MIT | Second choice for iOS (see below) |
| `torann` 0.3.2 | Swift (and others) | SHA2, AESGCM or ChaChaPoly | all | New, 0 stars | No. README: "not production ready and has not been independently audited" | MIT | No: says so itself; needs iOS 18, the app targets iOS 17 |
| `trancee/noise-protocol` 2.0.2 | Swift, Kotlin | many | many | New, 0 stars | No | Unlicense | No |
| `snow` 0.10.3 | Rust | all | all | Yes, 1,125 stars | No. README: "This library has not received any formal audit" | Apache-2.0 or MIT | No: would need a native addon for Electron on three platforms plus an iOS framework |

All rows verified by reading the downloaded source and README at the versions named. Download counts and dates are from the npm registry and the code host's API on 2026-12-03 (verified). "No audit found" means the README and repo mention none; I did not search the wider web for third-party reviews (not verified beyond the repo).

What is reviewed is the crypto underneath: Apple's CryptoKit, Node's crypto (BoringSSL inside Electron), and libsodium. `@noble/ciphers` was audited by Cure53 in 2024 (its README, verified), but it is not needed.

**If the owner wants a library anyway:** use `swift-noise` 0.1.1 on iOS, pinned exactly, with the same protocol name. It already replays the Conduit vector byte for byte (verified, run). Its public transport API takes no associated data, so the frame header could not be bound into the encryption (verified, source: `CipherState.encrypt(plaintext:)` is public, `encryptWithAD` is internal). It pulls in `swift-crypto` 4.5.2, which on Apple platforms re-exports CryptoKit (verified, source), so it adds little to the app binary but about 40 MB of source to the build. The Node side would still have no library that matches, so the desktop module is written either way.

## Q2. Do they give forward secrecy, and do they work with replay protection by sequence counter?

**Forward secrecy: yes, for every chat message.** From the Noise specification, section 7.7, for `IK` (verified, spec):

| Message | Sender proof | Secrecy |
|---|---|---|
| Phone to host, handshake 1 | 1: proven, but forgeable if the host's key is stolen | 2: readable later if the host's key is stolen, and **can be replayed** |
| Host to phone, handshake 2 | 2: proven | 4: weak forward secrecy |
| Every transport message, both ways | 2: proven | 5: **strong forward secrecy** |

So chat messages (transport) get strong forward secrecy: each connection makes fresh ephemeral keys, and stealing a long-term key later does not open past sessions. Verified (run): the pairing session and the reconnect session had different handshake hashes and keys, and a frame from the first session was refused in the second. The two handshake payloads must carry nothing that matters. In the spike they carry only the device names.

The `psk1` secret adds a second, symmetric key to the mix. A recorded session stays closed even if X25519 is broken later, as long as the per-link secret stays secret (assumed, from the spec's PSK rationale in section 9; not tested).

**Replay protection by sequence counter: yes.** Noise counts the messages in each direction and uses the count as the AEAD nonce (sections 5.1 and 11.4, verified). The spike puts that count on the wire in each frame header, binds the header into the encryption as associated data, and refuses any frame whose number is not exactly the next one. Verified (run, `--inject-replays`): the relay sent the host a duplicate of a frame and a frame from an earlier session with its number rewritten. The host refused both (`replay or reorder: expected seq 2, got 1` and `unable to authenticate data`) and kept serving the real frames.

Two replay cases outside the counter, both handled in the design below:

- **Handshake message 1 can be replayed.** The host answers, but the attacker cannot finish the handshake. Rule: the host never acts on the message 1 payload. The relay should rate-limit handshake starts.
- **A whole session cannot be replayed into a new one,** because the host's ephemeral key is new each time (verified, run).

## Q3. Do the Node and Swift sides interoperate?

**Yes.** Verified (run on this Mac):

- **Official vectors.** All 9 official vectors for this suite (cacophony: IK, IKpsk1, IKpsk2, KK, XX, XXpsk3; snow: IK, KK, XX) pass on the Node module under plain Node 22, on the same module inside Electron 44, and on the CryptoKit module. 11 of 11 with the two Conduit sessions.
- **Cross-language vector.** [085-vectors/conduit-pairing.json](085-vectors/conduit-pairing.json), made by the Node module, is reproduced byte for byte by the CryptoKit module and by `swift-noise` 0.1.1. Electron and plain Node produce an identical file.
- **Live run.** A Node host (run both inside Electron 44 and in plain Node 22), a Node relay that only forwards, and a Swift phone, over local TCP:

| Scenario | Result |
|---|---|
| Pair: QR offer, handshake, both sides show the code | Same 6-digit code on both (for example `629799` on host and phone) |
| Confirm, then host hands over link id and link secret | Stored; offer burned (single use) |
| Messages both ways in the pairing session | 2 each way, all decrypt |
| Reconnect with the link keys | Fresh session keys, same handshake hash on both sides, 3 messages each way |
| Relay replays a frame and injects an old-session frame | Both refused, real frames still accepted |
| Wrong pairing secret | Host refuses at message 1 and sends nothing back |
| Expired offer | Phone refuses to start; a phone that ignores the expiry is refused by the host |
| Phone removed at the host, then tries to reconnect | Host refuses at message 1 and sends nothing back |

The relay logged only frame sizes, frame types and the first bytes of ciphertext.

## Q4. Pattern, wire format, size

**Protocol:** `Noise_IKpsk1_25519_AESGCM_SHA256`. One name for pairing and reconnects.

- **Why IK:** the phone already has the host's key from the QR code, so a two-message (one round trip) handshake is enough, and the phone's key travels encrypted. XX would cost an extra message and would not use what the QR code already proved. KK would need the host to know which phone is calling before reading message 1.
- **Why psk1, not psk2 (WireGuard's choice):** with psk1 the secret is mixed into message 1, so the host checks it before replying. Verified (run): with a wrong secret under psk2 the host replied and even showed a code; under psk1 it refused at once and showed nothing. The spec allows any psk position (section 9.4, verified).
- **Prologue:** `conduit-pair-v1` plus the pairing id for pairing, `conduit-link-v1` plus the link id for reconnects. A mismatch fails the handshake.
- **Pairing code:** HMAC-SHA256 with the handshake hash as key over `conduit-pair-code-v1`, first 4 bytes as a big-endian number, modulo 1,000,000, shown as 6 digits. Both sides compute it from the handshake hash, which Noise offers for channel binding (section 11.2).
- **Frame:** 1 byte type (1 handshake one, 2 handshake two, 3 transport) + 8 bytes sequence (big-endian, 0 for handshake frames) + body. A transport body is AES-256-GCM ciphertext plus tag, with nonce = sequence and the 9 header bytes as associated data. All Noise messages are at most 65,535 bytes (section 3, verified), so a frame is at most 65,544 bytes. Pictures larger than about 64 KB must be split into several messages.
- **Same wire format on both sides:** yes, proven by the vector and the live run.
- **Size:** about 300 lines per side in the spike (Node 236 + 61, Swift 294 + 50), with no dependencies. For comparison: `swift-noise` is 1,466 lines plus `swift-crypto`; `@libp2p/noise` is 1.4 MB unpacked with 13 dependencies; `sodium-native` is 19 MB unpacked.

## Q5. Licence and long-term key storage

**Licence:** with no library, nothing new to clear. The checked-in upstream vectors come from cacophony (Unlicense) and snow (MIT or Apache-2.0); both are compatible with Apache 2.0, and the file records where each entry came from and the hash of the upstream file (verified). If the owner picks `swift-noise` (MIT) or `swift-crypto` (Apache-2.0), both are compatible (verified, their licence files).

**What is stored, per paired link** (fresh at every pairing, never the existing `user_public_keys` key):

| Side | Kept | Where |
|---|---|---|
| Phone | its link private key (32 bytes), the link secret (32 bytes), the link id, the host's link public key | One Keychain item per link |
| Host | its link private key, the link secret, the link id, the phone's link public key, last used | Sealed with the async secure store, main process only |

**iOS Keychain** (verified unless marked):

- A generic password item holding the raw 32-byte X25519 key (`Curve25519.KeyAgreement.PrivateKey.rawRepresentation`). The Secure Enclave cannot hold it: in the iOS 27.2 SDK the Secure Enclave key types are P-256 and ML-KEM only (verified, SDK interface).
- `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` and not synchronizable. Use `AfterFirstUnlock`, not `WhenUnlocked`, if the notification extension from ticket 086 must read the keys while the phone is locked (assumed; 086 decides).
- Put it in a Keychain access group shared with the notification extension (assumed; 086 decides).
- No biometric access control on the item. The Face ID gate belongs in the Chats screen (ticket 093). A biometric item would block the notification extension and prompt on every reconnect (assumed). Note that the app's existing `IdentityKeyService` stores its key with biometric access control through `KeychainAccess`; pairing must not copy that (verified, read).
- An unsigned command-line program cannot write to the data protection Keychain: the probe got `-34018` ("A required entitlement is not present") and wrote nothing (verified, run). Ticket 090's Keychain tests therefore need a signed test host, such as the app target on the simulator.

**macOS host:** seal the link record with `electron/services/secure-store/secure-store.ts` (`sealSecret` / `openSecret`), the async safeStorage layer every local secret already uses (verified, read). On macOS that is a Keychain-held key. Keep it out of vaults: the link must work while vaults are locked so the phone can show "host needs unlock". The known weaknesses carry over unchanged: Windows DPAPI is open to any same-user process, Linux may fall back to an unprotected store, and the macOS run-as-Node question is still open (spec, open questions).

## What tickets 088 to 092 must do

**088, Relay service**

- Forward binary WebSocket messages unchanged, up to 65,544 bytes each. Never parse, log or keep a body.
- Route by account, host and link id; the link id travels outside the encrypted frame. Refuse a link marked removed.
- Rate-limit handshake starts (type 1 frames) per account and link, since message 1 can be replayed.
- Keep no transport frames across connections: every connection starts with a new handshake, and old frames could never be read anyway.

**089, Pair a remote from the host**

- Add the Noise module as small pure files in the main process (for example under `electron/services/pairing/`), list them in `securityParts` in `stryker/scope.mjs`, and hold them to 80 percent.
- Tests to write first: the 9 upstream vectors in [noise-upstream-aesgcm-sha256.json](085-vectors/noise-upstream-aesgcm-sha256.json); the two sessions in [conduit-pairing.json](085-vectors/conduit-pairing.json) (handshake bytes, handshake hash, pairing code, every frame); a replayed or reordered frame is refused; a wrong secret is refused at message 1; an expired or already-used offer is refused; a reconnect from a phone key other than the paired one is refused; an all-zero X25519 result is refused.
- Vitest runs on plain Node (OpenSSL), which has ciphers Electron lacks. Use only `x25519`, `aes-256-gcm`, `sha256` and HMAC, and add one check that runs the vectors under Electron (`ELECTRON_RUN_AS_NODE=1`) or a guard test against other cipher names.
- QR code content: version, pairing id (16 random bytes), host link public key, pairing secret (32 random bytes), expiry. Show the code only after message 1 checks out. Store the phone's key only after the user confirms on both sides, then send the link id and link secret inside the encrypted link and burn the offer.
- Never act on a handshake payload. Requests start only after the handshake and the confirm.
- The stand-in remote in `scripts/verify/lib/pairing-remote.mjs` must speak this same protocol, ideally by importing the same module.

**090, Pair from the phone**

- Port the module to CryptoKit (the spike's `NoiseLite` is a template), ideally inside the `ConduitSync` package so Muter can reach it. Run the same two vector files in the package tests.
- Keychain item as in Q5. Tests that touch the Keychain need a signed test host.
- A wrong code means the user cancels; nothing is stored. A refused message 1 shows as a pairing failure.

**091, List and remove remotes**

- Removing at the host deletes the link record; the next reconnect is refused at message 1 (verified, run).
- The refusal sends nothing back, so the phone cannot tell "removed" from "host offline". The "removed" screen needs a signal from outside the encrypted link, such as the server's pairing record or the relay's refusal reason.
- Removing from another signed-in device marks the server record; the relay then refuses that link, and the host deletes its keys when it next sees the record.

**092, Host side of the remote chat link**

- Every request rides in transport messages only (strong forward secrecy, counter-checked). Any decrypt failure or out-of-order number ends the session; the phone reconnects with a new handshake.
- Requests sent again after a reconnect need their own request ids so the host can ignore repeats; the Noise counter does not span sessions.
- Bind each remote approval to the approval id, a hash of the exact tool call and an expiry inside the encrypted payload, as the spec already asks.
- Split anything over about 64 KB, such as session pictures.

## Still open

- No third-party review of the two modules. A short external review before the phone phase ships would close the "not a reviewed library" gap (assumed worth it; owner's call).
- Keychain behaviour inside a signed app and the notification extension: not run (ticket 086 and 090).
- Real networks and the real relay: the spike used local TCP only.
- Rekeying inside one long session was not needed: sessions end on reconnect, and the nonce space is 2^64.
