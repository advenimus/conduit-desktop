# iOS Chats area

Type: prototype
Status: resolved
Blocked by: 13, 16

## Question

Prototype: prototypes/ios-chats/index.html

Where does Chats live in the iOS app, and how do its flows look? The app has no tab bar (a custom workspace tab strip) and its whole shell is gated behind an open vault. Make rough mockups covering:

- Where Chats is reached from, including while vaults are locked.
- The pairing flow on the phone.
- A chat view driven from the phone, with live session cards.
- Approval requests, including from a push notification.
- The Face ID gate.

Follow the desktop layout from Desktop chat-first layout and the rules from Pairing and phone identity. Link the mockups as assets from this ticket.
- Inherited from Trusted vault lifecycle: design the "host needs unlock" state shown on the remote (see `issues/09-trusted-vault-lifecycle.md`, Carried to other tickets).
- Inherited from Approval rules: design the approval prompt on the remote. Normal approvals are one tap; always-ask actions need Face ID each time; first answer between host and remote wins (see `issues/11-approval-rules.md`, Answer).
- Follow the visual language and screen set of the desktop prototype (`prototypes/desktop-layout/`, see `issues/16-desktop-chat-first-layout.md`, Answer).
- Inherited from Pairing and phone identity: decide where Chats lives in the iOS app, since it has no tab bar, and the wording of generic push notifications, which can carry no details (see `issues/13-pairing-and-phone-identity.md`, Answer). Pairing needs a QR scan, so the app needs camera access, which it lacks today.

## Answer

Prototype: [prototypes/ios-chats/index.html](../prototypes/ios-chats/index.html) (13 screens plus an iPad layout). Notes: [prototypes/ios-chats/NOTES.md](../prototypes/ios-chats/NOTES.md). A browser check found 11 defects, and all were fixed. The fixes were spot-checked on screen for 8 snapshots, not every state.

The user reviewed it and decided on 2026-12-02:

1. **Placement: option B.** Chats opens full screen over the app. It is reached from a Chats row on the vault picker and a Chats button in the workspace tab strip. The vault-gated shell stays as it is.
2. **Passcode.** When Face ID fails or is not set up, the phone's passcode works for everything, including always-ask approvals. The recommendation was to require Face ID or Touch ID itself for always-ask approvals. See "Accepted risks".
3. **Notifications.** Only three fixed messages are ever sent: "Your agent needs you", "Your agent replied" and "Your agent is done". Press and hold one, and the remote fetches the real question from the host, so the user never approves blind. Always-ask actions open the chat.
4. **Accepted as shown.**
   - With one host, skip the host list and open that host's chats.
   - Pairing: confirm the code on both the remote and the host.
   - "Host needs unlock" still shows the host's chats, paused.
   - Long-press a message to rewind, with a one-time tip.
   - Terminal chats show greyed and open only on the host.
   - Session pictures refresh only while on screen and cannot be saved or shared.
   - Free users see the Chats row, then a plan sheet.
   - iPad uses two columns.
   - A removed remote sees a "removed" screen once, then the host is dropped.
   - "Needs you" across all hosts sits on top of the host list.
   - A new chat uses the host's last used approval mode.

### Accepted risks

Stated plainly. The user accepted it.

- Decision 2: anyone who knows the phone's passcode can approve anything from the remote, including revealing a secret to an agent. This loosens the earlier wording "always-ask actions need Face ID" in Approval rules (11) and Pairing and phone identity (13). Both tickets carry an addendum.

### Left for build-time design

From "What was awkward" in NOTES.md. Not decided here.

- SF Symbols cannot show in a web page, so the mockups use Lucide stand-ins. NOTES.md lists the SF Symbol to use for each.
- Two accent colors: iOS system blue and orange on the phone, sky blue and amber on the desktop. Same meanings.
- The workspace tab strip gets crowded with the Chats button added. Tabs scroll sooner on a small iPhone.
- Press and hold needs a notification extension that fetches from the host with the pairing keys. Its memory and time limits, and how the keys are shared with it, were not checked.
- Stale notifications: clearing one the host already answered needs the phone to hear from the host. Until then it shows "Already answered".
- Where "See plans" leads for Free users. App Store rules limit pointing to purchases outside the app.
- Full auto is easy to miss on New chat, as on the desktop. The "Last used" tag is the only hint.
- "This asset in this chat" fits on the phone as a stacked button, but is tight in the iPad's one-row layout.
- Not mocked: the Chats icon in the workspace sidebar footer (in the recommendation, but not named in decision 1), paused and archived chats on the phone, the sideways picture, swipe actions on rows, and changing mode or reach from the header chips.
