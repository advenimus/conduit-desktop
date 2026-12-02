# Pairing and phone identity

Type: grilling
Status: resolved
Blocked by: 05, 08, 24

## Question

How does a phone become a remote paired with a host desktop, and what may it do?

- Pairing flow: QR code, code entry, or an approval on the desktop; what each side shows; what is exchanged.
- The registry of remotes: where it lives, what it records, how the user sees and names remotes.
- Revoking: from the desktop, from the phone, and from another device; what happens to open chats.
- The Face ID gate: when the phone asks for Face ID (each chat, each session, a time window) and what it unlocks.
- How pairing relates to the existing 5-device cap and to plan tiers (pairing is Pro/Team).
- What the phone may see and do: view chats, start chats, answer approvals, reveal passwords, take over sessions.

Use the findings of Phone to desktop relay for what the backend and existing keys can support.
- Inherited from Trusted vault lifecycle: the remote shows a "host needs unlock" state until someone unlocks the trusted vaults at the host after a restart (see `issues/09-trusted-vault-lifecycle.md`, Carried to other tickets).
- Inherited from Chat data and session ownership: decide what a remote may see of a chat, including saved screenshots, which can hold secrets shown on screen (see `issues/12-chat-data-and-session-ownership.md`, Answer).
- Inherited from Scheduled chats: decide whether a remote can create or edit scheduled chats (see `issues/15-scheduled-chats.md`, Carried to other tickets).

## Answer

Decided with the user on 2026-12-02.

1. Pairing flow: the host and the remote are signed in to the same Conduit account. The host shows a QR code. The remote scans it. Then both show a short code, and the user confirms the codes match. The QR code expires after a few minutes. Pairing makes fresh keys just for this link.
2. What the remote can do: read and send messages, start new chats, pick the approval mode and vault reach, approve or deny, rewind, and see screenshots and session cards as pictures. It cannot take over a session by hand. It can never see a password. A reveal approved from the remote goes to the agent, not onto the remote's screen.
3. Face ID: asked each time Chats is opened after the app was closed or in the background for more than about a minute, and for each always-ask approval. Not for every message.
4. Lost phone: a remote can be removed from the host's settings, or from the user's account on any signed-in device. It loses access at once. A paired remote does not use an extra device slot. A host lists every remote paired to it and when each was last used.
5. Scheduled chats from the remote: it can see them and their runs, pause or resume one, and start a run now. Creating or changing a schedule is done at the host.
6. Phone gate: Chats is reachable after Face ID even when no vault is open on the phone. The phone's own vaults stay locked until needed for connecting by hand.
7. Host offline: the remote keeps no chat history. It shows the host's name and when it was last seen, and nothing else.
8. Live link: add a small relay service beside the backend. It only passes end-to-end encrypted chat messages between remote and host and cannot read them. The user chose this after the relay speed spike (ticket 24) showed the existing function path failing under load on localhost. The user accepted the cost: one more server piece to run and watch.
9. Earlier premises that still hold: pairing is a paid feature (Pro and Team). The link goes through Conduit's backend and needs a signed-in account. One remote can pair with several hosts. Push notifications are sent for replies and approval requests. The remote shows "host needs unlock" until the start unlock is done (ticket 09).

### Known constraints

- The existing per-user identity key is copied to every device and backed up on the server behind a weak recovery passphrase, so it must not be reused (ticket 05).
- Pairing needs new per-device keys, a handshake with forward secrecy, and replay protection by sequence counter (ticket 05).
- Appwrite Realtime is one-way with no replay, so the receiver re-reads by sequence number after a reconnect (tickets 05 and 24).
- Push through Appwrite Messaging on the targeted version can only be a generic wake-up with no details (ticket 05).
- The iOS app has no push setup, no camera or QR code, no tab bar, and its whole shell is gated behind an open vault today.

### Open details

Not decided here.

- Phasing and migration (18): where the relay service runs and how it is deployed and monitored, and whether pairing records and presence still use Appwrite tables.
- Phasing and migration (18): what happens to pairings when a paid plan lapses.
- iOS Chats area (17): the wording of generic push notifications.
- iOS Chats area (17): where Chats lives in the iOS app, since it has no tab bar.
- Test strategy (19): tests for pairing, the handshake and revocation are in the mutation-required set. Ticket 19 already covers this, so no edit is needed there.

### Addendum from iOS Chats area

When Face ID fails or is not set up, the phone's passcode works for opening Chats and for always-ask approvals, which loosens decision 3 (accepted risk, see `issues/17-ios-chats-area.md`, Answer).
