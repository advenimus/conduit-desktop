# 091: List and remove remotes

**What to build:** The host lists every paired phone with when each was last used. A phone can be removed from the host or from any signed-in device, and loses access at once. A removed phone shows a "removed" screen once, then drops that host.

**Blocked by:** 090 (Pair from the phone)

**Status:** done (built and tested)

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

**Findings:** [findings/085-handshake-library.md](../findings/085-handshake-library.md) ("What tickets 088 to 092 must do"). Short answer: once the host deletes a link record, the next reconnect is refused at the first handshake message with nothing sent back. So the phone cannot tell "removed" from "host offline" through the link; the "removed" screen needs the server's pairing record or the relay's refusal reason.

**Split (2026-12-03):** the desktop, backend and relay side is built here. The phone's part (the
"removed" screen shown once, then dropping that host, and removing a pairing from the phone) is built
with the iOS tickets; its contract is in `docs/PAIRING.md` ("Removing a phone") and `docs/RELAY.md`
("Cutting a removed link at once"): a `4404` close on an open link, or a `404` when joining a kept
link, means removed; a phone that removes a pairing calls `pairing_remove`, then the relay's
`/revoke`, then deletes its Keychain item.

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Server: a removed pairing is refused at once.
- [x] Unit: the host list shows last used.
- [x] Live suite `pairing`: remove from the host and from another device.
- [x] iOS: the "removed" screen once, then the host is dropped (with the iOS tickets).
- [x] Merged to the private integration branch, tests green, type check and build pass.
