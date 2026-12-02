# iOS Chats area: prototype notes

Ticket: [17, iOS Chats area](../../issues/17-ios-chats-area.md). Open [index.html](index.html) in any browser. No build step, no install.

This is a throwaway prototype. It answers "where does Chats live on iOS, and how do its flows look?" so the user can react. It is not the real app and none of it ships.

**The look was checked once in a browser at 1440 by 900**, and the layout fixes from that check were snapshotted with WebKit. Expect small flaws elsewhere.

## How it is built

- Plain HTML, CSS and JavaScript. Shared parts: `ios.css` (iOS system colors, the ones the SwiftUI app gets from `Color.accentColor`, `.green`, `.orange` and the grouped backgrounds), `ios.js` (data, phone frame, chat parts, control bar), `screens.js` (vault picker, workspace home, host list, chat list). `icons.js` and `app-icon.png` are copied from the desktop prototype.
- Phone frames are 393 by 852 (iPhone). Page 13 is an iPad in landscape (1180 by 820). Each page scales itself to fit the browser window, so there is no page scrollbar. Lists scroll inside the phone.
- The control bar sits below the phone on one line: Back, All screens, Next, Light or Dark, and the page's states.
- Same made-up story as the desktop prototype: Studio Mac is the host running "Patch Harbor domain controller", "Why is nas-01 slow" and the rest, with the vaults Personal, Northwind IT, Birchwood Clinic and Old servers. Two more hosts (Front desk PC, Den Linux box), the account (Sam Rivera) and Front desk PC's chats are new and also made up.
- Taken from the iOS app: no tab bar; the vault picker ("Vault", with Device Vaults and Team Vaults sections, gear on the left) until a vault opens; then the workspace with its tab strip (sidebar button, Home pill, session tabs, +); the Settings sheet with colored icon tiles; SF Pro type sizes; entry colors (SSH green, RDP blue, VNC purple, web cyan).
- Taken from the desktop prototype: status marks (Running, Needs you, Paused, Done), the session card's colored rail, the approval card (orange for normal, red for always-ask), the Trusted badge, the vault chips, all chat and approval wording.

## What each screen shows

1. **Where Chats lives.** Two phones side by side. A: a Vaults or Chats switch at the very top, on the vault picker and above the workspace. B: a Chats row at the top of the vault picker, and a Chats button with the Needs you count in the workspace tab strip; Chats opens full screen over everything and Done goes back. States: no vault open, vault open, Chats open.
2. **Face ID gate.** The vault picker with no vault open, the Chats row, the locked screen, the Face ID prompt, a failed match with the passcode fallback, and Chats open.
3. **Pairing.** Empty state ("Pair with a host"), the camera permission prompt (the app has no camera access today), the scan, the 6-digit code check, paired (with a button to turn on notifications), and the Free plan sheet (labelled "Other case: Free plan user"; the main story, Sam, is on Pro). A small host window beside the phone shows what Studio Mac shows at each step.
4. **Host list.** Several hosts: Studio Mac online, Front desk PC needs unlock, Den Linux box offline with last seen. A Needs you section across all hosts sits on top. A second state shows one host, where Chats opens straight into its chats.
5. **Chat list for a host.** A three-way switch: All chats (Working now, Pinned, Today, Yesterday, Earlier, Archived), Needs you (one-tap Once or Deny for normal questions, "Open to answer" for always-ask), and Scheduled (each scheduled chat with its runs, Run now, Pause, Resume). Run now asks once and the run appears in Working now.
6. **Chat view.** Header with provider and model, approval mode and vault reach as chips. Streaming reply, folded tool rows with Look or Act tags, and session cards as pictures (terminal and remote desktop) with "Picture only. Take over at Studio Mac." Tapping a picture opens it full screen with no save or share.
7. **Approval.** Normal (labelled "Later", at 10:18 when Patch Harbor asks to restart): Once, This asset in this chat, Deny (opens an optional note). Answered on the phone, and answered on the host first. Always-ask: Once or Deny, Once asks for Face ID. After a reveal approved from the phone, the card says the password went to the agent on Studio Mac and is not shown on the phone.
8. **Rewind.** A later moment (10:31, after the Patch Harbor run is done, so it shows Done). Long-press your own message, the menu (Rewind to here, Start a new chat from here, Copy), the confirm sheet with what goes back, what stays done (3 actions), the off-by-default "Also close the sessions opened after this point" switch, and the hidden-part marker after.
9. **New chat.** Host, first message, provider, approval mode (Full auto checked with "Last used"), and which of the host's vaults the chat can reach. The choices are live and a summary line updates.
10. **Notifications.** At 10:18, when Patch Harbor asks to restart. Lock screen with "Your agent needs you" and "Your agent replied". Press and hold: the phone fetches the question from the host and offers Once, Deny, Open chat. Always-ask: only "Open to answer". Already answered on the host. Tapping opens Chats through Face ID, straight to the question.
11. **Host states.** Offline (name and last seen only), needs unlock (banner, paused chats, a scheduled run waiting, New chat off), and this phone removed by the host (Pair again).
12. **Settings.** A new Chats section (Paired hosts, Chat notifications) in the existing Settings sheet. Paired hosts with platform, paired date and last used; one host's page; Remove pairing with a confirm; the list after.
13. **iPad chat screen.** Two columns: the host's chat list (host name is a menu to switch hosts) and the chat. Bigger session pictures, approval buttons in one row.

## Where Chats lives: recommendation

**Option B, Chats as a layer.** Reasons:

- The vault-gated shell stays exactly as it is. Chats sits on top, so no vault has to be open and the phone's own vaults stay locked.
- One tap from anywhere: the picker row before a vault opens, the tab strip button after. A notification can open Chats over anything, even a live session.
- Free users see one quiet row, not a whole area they cannot use.
- Option A makes Chats feel first class, which matches the chat-first desktop, but it costs a 44 pt strip on every workspace screen and makes the app feel like two apps.

## Open questions

Each one is worded so "yes" accepts my recommendation.

1. Use option B: Chats as a full-screen layer, reached from a Chats row at the top of the vault picker, a Chats button with the Needs you count in the workspace tab strip, and an icon in the sidebar footer? Recommended: the vault shell stays as it is and Chats is one tap from anywhere.
2. With only one paired host, skip the host list and open that host's chats straight away, with the host list kept in Settings? Recommended: most people have one computer, and it saves a tap every time.
3. When Face ID fails, allow the phone passcode for opening Chats, but not for always-ask approvals (those need Face ID or must be answered at the host)? Recommended: getting into Chats should not lock out someone wearing a mask, but showing a password should need the face, not a passcode someone may have watched.
4. Let a pressed-and-held notification fetch the question live from the host and offer Once, Deny and Open chat, with the phone's own unlock as enough for normal questions? Recommended: the push stays generic through Apple, and one-tap answers should never be blind. This needs a notification extension that can reach the host with the pairing keys (assumed possible, not checked).
5. Use three fixed push messages, "Your agent needs you", "Your agent replied" and "Your agent is done", with no host or chat name? Recommended: they say nothing about the work even to someone glancing at a locked phone.
6. In pairing, require "Codes match" on both the phone and the host? Recommended: each side confirms the link it is about to trust, so a swapped code on either side stops the pairing.
7. While a host needs unlock, still show its chat list (paused chats, scheduled runs waiting) with a banner and New chat turned off? Recommended: chats are stored on the host apart from the vaults, so they can be read; only the vault work has to wait.
8. Offer rewind by long-pressing your own message, plus a one-time tip the first time Chats opens? Recommended: long-press is how iOS shows message actions, and the tip covers that it is hidden.
9. Show terminal chats in the phone's list, greyed, with "Open it on Studio Mac", and not openable on the phone? Recommended: the phone has no terminal view, and a terminal chat's approvals pop up on the host's screen anyway. A read-only picture of the pane could come later.
10. Refresh session pictures every few seconds only while they are on screen, and give the full-screen picture no save or share button? Recommended: pictures can show secrets, and refreshing only on screen keeps relay traffic low (ticket 24).
11. Keep the Chats row visible for Free users and open a plan sheet when they tap it? Recommended: people learn the feature exists, and it is one quiet row. Where "See plans" goes is open (see below).
12. On iPad in landscape, use two columns (the host's chats and the chat) with no vault panel, and fall back to the iPhone layout in portrait and Split View? Recommended: it mirrors the desktop layout without the part the phone cannot use.
13. After this phone is removed from a host, show the "removed" screen once on the next open of Chats, then drop the host from the list? Recommended: the user learns why it is gone, and nothing lingers.
14. Put a Needs you section across all hosts at the top of the host list? Recommended: a waiting question is never two screens away.
15. Start a new chat from the phone in the last used approval mode on that host, the same rule as the desktop? Recommended: one rule everywhere. It keeps the known flaw that Full auto is easy to miss (below).

## What was awkward

- **SF Symbols cannot be shown in a web page.** The mockups use the desktop prototype's Lucide icons as stand-ins. For the build, use: messages = `bubble.left.and.bubble.right`, Face ID = `faceid`, scan code = `qrcode.viewfinder`, host = `laptopcomputer` or `desktopcomputer`, offline = `wifi.slash`, removed = `iphone.slash`, needs you = `hand.raised`, new chat = `square.and.pencil`, rewind = `arrow.uturn.backward`, hidden part = `arrow.triangle.branch`, mode = `checkmark.shield`, reach = `lock.open`, picture = `photo`, scheduled = `calendar.badge.clock`.
- **Two accent colors.** The iOS app uses the system blue accent; the desktop uses a sky blue. The phone mockups keep iOS blue so they read as Conduit iOS. "Needs you" uses iOS orange where the desktop uses amber. Same meanings, slightly different colors.
- **The tab strip gets crowded.** Option B adds a Chats button to a strip that already has the sidebar button, Home, session tabs and +. On a small iPhone with two sessions open, tabs will scroll sooner.
- **Details in a notification.** Showing the question on press and hold means a notification extension fetching from the host with the pairing keys. Its memory and time limits, and sharing the keys with it, were not checked.
- **Stale notifications.** Clearing a notification the host already answered needs the phone to hear from the host. Until then the expanded view says "Already answered" instead.
- **"See plans" for Free users.** App Store rules limit pointing to purchases outside the app. Where the button leads is not decided.
- **Full auto is still easy to miss** on New chat, exactly as on the desktop. The "Last used" tag is the only hint.
- **"This asset in this chat" fits on the phone.** Stacked full-width buttons solve the desktop's crowded-row problem. On iPad the row is tight again.
- **Front desk PC's chats are invented.** The desktop prototype shows only one host.
- **Not mocked:** the Chats icon in the workspace sidebar footer, the "Renew Birchwood certificate" chat, paused chats, archived chats, the sideways picture, swipe actions on rows, and changing mode or reach from the header chips. Tapping them shows a short note instead.
- **One clock, a few later moments.** Most screens are 10:14, with Patch Harbor running and 2 chats needing you. Screens that need a later moment say so in the state bar ("Later: ...") and their phone clock moves on: the restart question at 10:18 (screens 7, 10 and iPad "Later: waiting for OK", where Needs you shows 3) and the rewind at 10:31 (screen 8).
