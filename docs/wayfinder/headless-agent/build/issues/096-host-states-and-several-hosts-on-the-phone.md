# 096: Host states and several hosts on the phone

**What to build:** When the host is off or asleep, the phone shows only its name and when it was last seen, and keeps no chat history. When the host needs an unlock, its chats show paused with a banner and New chat is off. With several hosts, a Needs you section across them sits on top.

**Blocked by:** 093 (iOS Chats area behind Face ID or passcode)

**Status:** ready-for-agent (host and relay side built; iOS side open, waits for 093)

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

**Host side (built 2026-12-03, branch `build/096-098-host`).** The contract for the phone is `docs/REMOTE_LINK.md`, "Host states", `host.summary` and `host.changed`, and `docs/RELAY.md` for `lastSeenAt`.

- Needs an unlock: `host.info` and the new `host.summary` carry `needsUnlock` and `lockedVaults` (trusted vaults locked on the host, from `electron/services/remote/host-state.ts`); `chat.start` is answered `needs_unlock` while it holds; the host pushes `host.changed` when a vault opens or locks.
- Several hosts: `host.summary` gives each host's state and its waiting questions with call and offer, without listing chats, so the phone builds one Needs you section across hosts and answers on each host's own link.
- Last seen (decided here): it comes from the relay's memory, not from the pairing's `last_used_at` (that is written at most hourly and only when the phone used the link, so it says nothing about the host being up). A phone joining while its host is away hears `{"type":"peer","state":"down","lastSeenAt":<ms or null>}`; nothing about presence is stored (D15). The phone shows the later of that and its own last session with the host.

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] iOS package tests: each host state shows as stated; Needs you gathers questions across hosts. (Open: iOS side, after 093.)
- [x] Unit: the host reports "needs unlock" after a restart until someone unlocks. (`host-state.test.ts`, `remote-chats.test.ts`; live `pairing` `host-needs-unlock-after-restart`, `host-off-shows-last-seen`.)
- [ ] Merged to the private integration branch, tests green, type check and build pass.
