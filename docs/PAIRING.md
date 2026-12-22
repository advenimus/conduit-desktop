# Pairing a phone with a computer

A phone paired to a computer is a **remote**; the computer is the **host**. This page is the contract
both sides follow: what the QR code holds, the handshake, the short code, the frames and messages on
the link, and what each side keeps. The bytes are pinned by the test vectors in
`electron/services/pairing/__vectors__/`; a phone implementation must reproduce them exactly.

The host side lives in `electron/services/pairing/` (main process only). The relay that carries the
link is described in `docs/RELAY.md`.

## Protocol

One fixed Noise protocol (Noise specification revision 34), for pairing and for every later session:

```
Noise_IKpsk1_25519_AESGCM_SHA256
```

- **Roles.** The phone is the initiator. The host is the responder. The phone knows the host's static
  key in advance (from the QR code), so the pattern is `IK`.
- **psk1.** A 32-byte pre-shared secret is mixed in at the end of the first message, so the host
  refuses a phone without it before it replies. At pairing the secret comes from the QR code; on
  every later session it is the link secret the host handed over at pairing.
- **Primitives.** X25519, AES-256-GCM, SHA-256, HMAC-SHA256 and the Noise HKDF. Nothing else. These
  are the only ones in both the Electron main process (BoringSSL) and CryptoKit.
- **Nonce.** 12 bytes: 4 zero bytes, then the 64-bit message counter big-endian (Noise's AESGCM rule).
- **Low-order keys.** An X25519 result of all zeros is refused, and the handshake ends.
- **Payloads in the handshake** carry only display names (below). Neither side ever acts on them:
  message 1 can be replayed by anyone who saw it.

Transport messages get strong forward secrecy: each session makes fresh ephemeral keys, so stealing
a long-term key later does not open earlier sessions.

## The QR code

The host shows a QR code (byte mode, error correction M) whose text is:

```
conduit-pair-v1:<base64url, no padding, of 104 bytes>
```

| Bytes | Field |
|---|---|
| 0 to 15 | Pairing id: the 16 bytes of a UUID. It is also the link id the relay routes by, now and after pairing |
| 16 to 31 | Host id: the 16 bytes of the host's UUID, which the relay needs |
| 32 to 63 | The host's static public key for this link (X25519), fresh for every pairing |
| 64 to 95 | The pairing secret (32 random bytes), the psk of the pairing handshake |
| 96 to 103 | Expiry: milliseconds since 1970, unsigned 64-bit big-endian |

The code is good for five minutes. The phone refuses to start with an expired code. The host
refuses a first message after the expiry by its own clock, and the server refuses to confirm the
pairing after the expiry by its clock, so a phone that ignores the expiry gets nowhere. The expiry
and the phone's wait for `linked` (step 7) are wall time: when the computer wakes from a sleep past
either, the host ends the pairing at once and says why, rather than when a timer that stood still
through the sleep comes round. On a wake before either, the host times it again from the wall time
left, so it still ends on time.

## The link through the relay

Both sides join the relay with a relay token for that pairing, minted from the same account's
session right before (`relay_token`, `docs/RELAY.md`, Relay tokens); the relay never sees the
session itself:

```
<relay>/link?host=<host id>&link=<pairing id>&role=remote     (the phone)
<relay>/link?host=<host id>&link=<pairing id>&role=host       (the host)
```

The relay lets a pending pairing through only until its expiry, and only for the account that
started it: the server gives a token for a pairing only to its own account, so a phone signed in to
another account that scans the QR code gets no token for it (`P0002`) and cannot join.

The phone's notification extensions open their own sessions on a paired link as a **lookup**, with
the pairing's lookup credential instead of a relay token (`docs/RELAY.md`, Lookups). On the
host's socket their frames carry one byte in front, `0x80`; the host runs a lookup's session apart
from the phone app's, so neither replaces the other. A lookup session follows Later sessions below
exactly (same keys, same handshake); the host serves it only `question.get` (`docs/REMOTE_LINK.md`).

## Frames

Every binary WebSocket message is one frame:

| Bytes | Field |
|---|---|
| 0 | Type: `1` handshake message 1, `2` handshake message 2, `3` transport |
| 1 to 8 | Sequence, unsigned 64-bit big-endian. `0` on handshake frames |
| 9 on | Body |

- A handshake body is the Noise handshake message.
- A transport body is the AES-256-GCM ciphertext and tag under the session key, with the sequence as
  the nonce and the 9 header bytes as associated data.
- The receiver takes a transport frame only when its sequence is exactly the next one it expects.
  A frame sent again, out of order, renumbered, or from an earlier session does not open, and
  ends the session.
- A frame is at most 65,544 bytes; a transport message carries at most 65,519 bytes of plaintext.

## Prologues

```
pairing:   "conduit-pair-v1" (15 ASCII bytes) || pairing id (16 bytes)
reconnect: "conduit-link-v1" (15 ASCII bytes) || link id (16 bytes)
```

## Pairing, step by step

1. The host asks the server for a pending pairing (`pairing_start`), makes a fresh static key pair
   and a fresh pairing secret, joins the relay as host, and shows the QR code.
2. The phone scans it, checks the prefix, the length and the expiry, joins the relay as remote, and
   sends handshake message 1 with the payload `{"device":"<phone name>"}` (UTF-8 JSON). Scan only the
   code on the screen of your own computer.
3. The host answers only the first phone that proves the pairing secret. A wrong secret, a bad frame
   or an expired code gets no answer at all. Any later message 1 for the same code is ignored.
4. The host sends handshake message 2 with the payload `{"host":"<computer name>"}`.
5. Both sides compute the **short code** from the handshake hash and show it:

   ```
   code = HMAC-SHA256(key = handshake hash, data = "conduit-pair-code-v1")
   number = first 4 bytes of code, unsigned big-endian, mod 1,000,000
   shown as 6 digits with leading zeros, grouped "123 456"
   ```

6. The user compares the codes and confirms on both sides, in either order. Once the user says the
   codes match, the phone makes this pairing's approval key (The approval key, below) and sends the
   transport message `{"t":"confirm","approvalKey":"<130 lowercase hex>"}`. A phone that cannot make
   one sends `{"t":"confirm"}`. If the user says the codes differ on the phone, it sends
   `{"t":"cancel"}`, keeps nothing and stops.
7. Once both confirmed before the expiry, the host keeps the link (sealed, below), confirms the pairing
   on the server (`pairing_confirm`; refused after the expiry), and only then sends
   `{"t":"linked","linkId":"<32 hex>","linkSecret":"<64 hex>"}`. The phone keeps the link on that
   message and not before, with the id of the account it is signed in to. The relay drops a frame
   with nobody on the other side, so the host sends `linked` (one frame, made once) only while the
   relay says the phone is on the link; after a relay drop it waits for the phone to join again. A
   phone that confirmed waits for `linked` until 30 seconds past the expiry. If the host has not
   sent it by then, or the relay removes the link, the host ends the pairing on the server
   (`pairing_remove`) and drops the keys it kept (it keeps them while the server cannot be reached,
   so the phone stays listed, and removable, on both).
8. If the host ends the pairing (codes differ, the code expired, the server refused) it sends
   `{"t":"cancel"}` when it can. The phone keeps nothing.

Transport messages are UTF-8 JSON. A side that gets a message it does not know ends the pairing.

## The approval key

The phone signs every answer that allows an always-ask question (docs/REMOTE_LINK.md, Answering a
question) with a key it makes for this pairing alone, after the user says the codes match:

- **The key.** ECDSA P-256, made in the phone's Secure Enclave. The private key never leaves the
  chip; the phone keeps only the blob the chip hands back, which no other device can use.
- **Its access control.** `privateKeyUsage`, `biometryCurrentSet` or `devicePasscode`, protection
  `whenPasscodeSetThisDeviceOnly`. Each signature needs a fresh Face ID or Touch ID check of the faces or fingers enrolled
  when the key was made, or the passcode. A face or finger enrolled later never satisfies it, so changing the enrolled
  biometrics does not quietly keep the key usable by a new face or finger; the passcode still works (whoever knows it could
  enrol a face or finger anyway). No passcode, no key; removing the passcode destroys it. The phone asks for the biometric check
  only by using the key, never with a separate yes or no.
- **On the wire.** `approvalKey` in the phone's confirm: the raw uncompressed point (`0x04`, x, y; 65
  bytes) as 130 lowercase hex digits. It travels only inside the encrypted pairing session. The host
  refuses (ends the pairing as a broken link) a confirm whose `approvalKey` is not that form or not a
  point on P-256.
- **Kept.** The host keeps it with the link in the sealed link store. A link paired before approval
  keys, or by a phone that could not make one, has none: its normal answers and its Deny work as
  before, and an always-ask allow is refused with "Pair again to approve this from your phone."
- **Simulator.** The iOS simulator's Secure Enclave refuses any biometric or passcode access control,
  so a simulator build makes the key without one and asks the biometric check itself right before it signs. That
  step is compiled into simulator builds only (`scripts/check-approval-key-device.sh` in the iOS repo).

## Later sessions

Every session after pairing is a new handshake of the same protocol, with the link prologue, the
link secret as psk, and an empty payload in message 1. Message 2 carries the host's run id, or
nothing from an older host (`docs/REMOTE_LINK.md`, Sessions). The host answers only the phone key it paired with; anything
else (another key, the wrong secret, a removed link) gets no answer. Requests then travel only in
transport messages. A request sent again after a reconnect keeps its id: the sequence counter starts
again with each session, but the host remembers the ids it acted on across sessions, so a message,
new chat or answer sent again under the same id is answered as before and not acted on twice
(`docs/REMOTE_LINK.md`, "Sent again after a drop"). The requests, answers and pushes of a session are in
`docs/REMOTE_LINK.md`.

## Removing a phone

A paired phone is removed from its host (Settings, Phone) or from any signed-in device of the same
account. Removal is for good: to use the phone again it is paired again, with fresh keys.

1. The device calls `pairing_remove(p_id, p_device_name)` with the link id and its own name. The
   server accepts it only for the caller's own pairing, on any plan, marks it `removed` and records
   when and from which device. Relay tokens minted from then on no longer list the link.
2. Right after, the same device mints a relay token for that link and asks the relay to cut it now:
   `POST <relay http>/revoke?link=<link id>` with that token (`docs/RELAY.md`, "Cutting a removed
   link at once"). The token no longer lists the link, so the relay closes both sides with `4404`.
3. The host learns it from the server: every relay token it mints for the link, to join and to
   refresh (at least every three minutes while the link is open, on its own clock, whatever the relay
   sends), says whether the link is live. A token that no longer lists it, or the relay closing the
   link with `4404`, stops the link at once; the host then asks the server for the status of its kept
   links, and drops each one the server says is `removed` (or no longer has), with its sealed keys.
   It does the same check whenever it brings its links up to date: at start, at sign-in, after
   pairing. A host that was off when the phone was removed drops it before it ever opens the link
   again. So revocation never rests on the relay: a relay that keeps forwarding for a removed phone
   loses it at the host's next refresh. The host never drops keys on the relay's word alone, and
   keeps every link's keys when the server cannot be asked (the link stays stopped for that run).
4. The phone: a `4404` close on its open link, or a `404` answer when it joins, only sends the link
   back to the server: it joins again with backoff, and the relay token it mints for that join (or
   for a refresh, at least every three minutes while the link is open) says whether the pairing is
   still live (`links` lists the link) or was removed (`links` is empty). Anything on the path can
   answer `404` (a proxy, a lost route), so it never drops a link on the relay's word
   alone, and keeps it while the server cannot be asked. When the token says a pairing it kept for the
   signed-in account was removed, it shows a "removed" screen for that host once (the host's
   name, that this phone can no longer reach its chats, and that pairing again brings it back), then
   deletes that link's Keychain item and forgets the host. It never retries that link. A phone that
   removes a pairing itself first takes that host out of Chats and leaves its link, so the relay's cut
   in step 2 is not taken as a removal by the host; then it does steps 1 and 2 and deletes its own
   Keychain item, without the screen.

The phone joins, lists and shows only the links kept for the account signed in on it; another
account's links stay in the Keychain untouched (signed in to that account again, they work again).
The server gives no relay token for another account's link (`relay_token` answers `P0002`), and the
phone never deletes a link of another account on it. A link kept before the phone recorded accounts (no account id) is
joined while someone is signed in: once the relay takes it (the server gives tokens only for the
signed-in account's own pairings), it is kept for that account from then on; a `P0002`, or a token
saying it was removed, deletes nothing and shows no "removed" screen, and the phone tries it again the next time the app starts or the account changes.

The removed screen needs no message from the host: the server's relay token says it, so it also works
when the host is off. The handshake gives no such signal: a host without the link answers nothing at all.

## When a phone was last used

The host notes a phone's last use on the server (`pairing_touch`) when the phone opens a session or
sends a request, at most once an hour per link, never per message. The server keeps the same limit, so
a busy link writes the row at most once an hour. Settings, Phone shows it as "Last used within the
hour", then in hours, days, or the date.

## What each side keeps

| Side | Kept | Where |
|---|---|---|
| Host | link id, host id, its static key pair for the link, the phone's static public key, the link secret, the phone's name, when it paired, the phone's approval key (public half) when it sent one | One file per account, sealed by the system key store (`electron/services/pairing/link-store.ts`), main process only, outside every vault. Where the key store does not protect secrets nothing is written and pairing is refused |
| Phone | its static private key for the link, the link secret, the link id, the host id and the host's public key, the Secure Enclave blob of its approval key, and the id of the account it paired under; apart, the link's lookup credential | One Keychain item per link: this device only, not synchronizable, available after first unlock, no biometric access control on the item (the approval key carries its own, inside the chip), in an access group the app's notification extensions can read; the lookup credential in a second item of the same group, removed with the link. The extensions never get the account's session |
| Server | `pairings` row: id (the link id), account, host id, host and phone names, status, expiry, when it was last used, and for a removed pairing when and from which device | Written only through `pairing_start`, `pairing_confirm`, `pairing_cancel`, `pairing_remove` and `pairing_touch` |

The phone's static key is made fresh for each pairing. Neither side reuses the account's shared
key pair (`user_public_keys`). A paired phone does not use a device slot.

## Test vectors

`electron/services/pairing/__vectors__/`:

- `noise-upstream-aesgcm-sha256.json`: the 9 official Noise vectors for this suite (cacophony and
  snow), unedited, each marked with its source.
- `conduit-pairing.json`: one pairing session and one reconnect session of this protocol, with fixed
  keys: every handshake and transport message, the handshake hash, the short code, and every frame
  with its header. Fields follow the cacophony format; `link_frames` lists the frames in order with
  the side that sent them.

The confirm that carries an approval key is pinned by `confirm_message` in
`electron/services/remote/__vectors__/remote-approval.json` (docs/REMOTE_LINK.md).

Desktop tests: `npx vitest run electron/services/pairing` (they also replay every vector inside
Electron's own Node). A phone implementation runs the same two files in its package tests, and the
approval vector too.
