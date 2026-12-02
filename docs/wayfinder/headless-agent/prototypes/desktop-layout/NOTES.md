# Desktop chat-first layout: prototype notes

Ticket: [16, Desktop chat-first layout](../../issues/16-desktop-chat-first-layout.md). Open [index.html](index.html) in any browser. No build step, no install.

This is a throwaway prototype. It answers "what should the chat-first desktop look like?" so the user can react. It is not the real app and none of it ships.

## How it is built

- Plain HTML, CSS and JavaScript. Shared parts: `proto.css` (colors copied from `src/styles/tokens.css` and `schemes.css`, Modern scheme, the app default), `proto.js` (chat list, vault sidebar, tab strip, the control bar), `chat.js` (the sample chat), `icons.js` (Lucide icons copied from the repo's `lucide-react`, the default icon pack).
- Brand assets are the repo's own: `app-icon.png` from `public/`, `tray-icon.png` from `resources/icons/tray/`, and the Claude and Codex marks from `src/components/ai/EngineLogo.tsx`.
- Look kept from today's app: system font at 13 px, 22 px tree rows, entry type colors (SSH green, RDP blue, VNC purple, web cyan), pill tabs with the sky accent, team vaults marked by an accent edge. The layout is new. Patterns come from the chat-app research; no other app's look is copied.
- Dark is the default. The bar at the bottom of every page switches to light and steps through states.
- All names, servers and vaults are made up.

## What each screen shows

1. **Home, two variants.**
   - 1A: chat list on the left, the open chat in the middle, all vaults on the right.
   - 1B: one left rail that switches between Chats and Vaults.
   - Chat list: "Working now" group at the top (needs you, running, paused), then Pinned, Today, Yesterday, Earlier. Hover a chat to pin or archive it. Archived and Scheduled chats sit at the bottom.
   - The "Needs you" view is a second tab on the list with its own count. It shows each waiting question with quick answers. Always-ask questions only offer "Open to answer".
   - Vaults: one collapsible section per vault, lock icon, Trusted badge, "Not trusted" link for open untrusted vaults, the locked vault greyed with Unlock. One search box covers all open vaults and says which vault each hit is in, and that the locked one was not searched. Lock Northwind IT to see the warning about chats using it.
   - Manual sessions: an "Open sessions" list sits at the top of the vault area, showing every live session and who owns it (a chat or "Manual"). Clicking an asset opens a manual session as a tab. Session tabs share the tab strip with the open chat (see question 2).
2. **Chat view.** Streaming reply, tool rows (collapsed by default, Look or Act tag, the approval that allowed it), an SSH session card and a remote desktop card with Take over, Hand back and Open in tab. The header shows provider (fixed), model, approval mode and which vaults the chat can reach. A Codex header is one of the states.
3. **Approval prompt.** Inline card in the chat, plus a "waiting for your OK" bar above the box that jumps to it. Normal: Once / This asset in this chat / Deny, where Deny opens an optional note. Always-ask, red: showing a password, and typing a password into an asset it does not belong to. Both offer Once or Deny only.
4. **Rewind.** A rewind button on your own messages opens a small menu. The confirm step says what goes back (the conversation) and lists what stays done (commands run, entries changed), and that sessions stay open. Afterwards your old text is back in the box, and a marker says what is hidden, with a button to show the hidden part and switch back to it.
5. **Session in a full tab.** The card opened to a tab. The chat list shrinks to an icon rail and the chat stays open on the right. A bar says who is driving: the agent (watch only) or you (after Take over, with Hand back). A manual session has no chat beside it and offers "Start a chat about nas-01".
6. **Start unlock and trust.** One prompt at app start lists the trusted vaults. One Touch ID opens every vault that has it. The rest ask for their password. Skipping says chats will wait and the phone shows "host needs unlock". The grant-trust dialog asks for the master password and lists, in plain words, what changes.
7. **New chat.** Provider, approval mode (starts on the last one used, marked "Last used"), and vault reach (all open vaults by default, or a chosen few).
8. **Paused chats.** After a restart: what closed, the approval that will be asked again, and a Continue button. Vault locked: why, plus Unlock and "Trust it instead".
9. **Terminal chat.** The provider's own program in a terminal pane, a strip that lists what it lacks (no rewind, no session cards, approvals pop up over the window, history kept by the program), and that pop-up.
10. **Tray with no window.** Tray icon with a count, a menu with "Needs you" and "Working now" chats, vault count, and Quit that says what it stops. Two desktop notifications: a normal one with Once / Deny / Open chat, and an always-ask one with only "Open to answer".

## Layout recommendation

Variant **1A, vaults on the right**. Reasons:

- Chats and vaults are both live at once. A chat's reach, a vault lock, and the "Open sessions" list all matter while you read a chat. Hiding vaults behind a switch (1B) means flipping back and forth.
- Today's app already has a vault tree on the left. Moving it right and giving the left to chats makes the chat-first change obvious without losing anything.
- 1B gives the chat about 290 px more width. That only helps at narrow window sizes. Use it as the fallback: below a set width, 1A collapses into 1B's switch.

## Open questions

Each one is worded so "yes" accepts my recommendation.

1. Use layout 1A (chats left, vaults right) as the main layout, folding into 1B's single rail on narrow windows? Recommended: you see vaults and chats together while chats work on them.
2. Keep one tab strip in the middle: the open chat is always the first tab, and session tabs (the agent's and manual ones) sit after it, with a small agent mark on the agent's tabs? Recommended: it matches today's tab strip and keeps sessions one click away.
3. Close an agent's sessions 30 minutes after the agent finishes and nobody touches them, and show that on the card? Recommended: long enough to read the result and take over, short enough not to hold servers.
4. When a card opens to a full tab, keep the chat in a panel on the right of the tab (hideable) instead of switching away from the chat? Recommended: you can talk to the agent while you watch or drive.
5. Make Take over always open the session in a full tab, rather than letting you type inside the small card? Recommended: driving a remote desktop in a 150 px card is not usable, and it makes "who has the keyboard" clear.
6. Put chats that are working (needs you, running, paused) in a "Working now" group at the top of the list, above Pinned and the date groups? Recommended: those are the chats you act on; finished chats sort by date.
7. Show the separate "Needs you" view as a second tab on the chat list with a count, plus the same count on the tray icon? Recommended: matches the research advice not to hide waiting questions in an unread dot.
8. Let normal approvals be answered straight from the "Needs you" view and from desktop notifications (Once or Deny), while always-ask ones must open the chat? Recommended: quick for small things, and the extra step suits passwords and deletes.
9. Show the hidden rewind part as a marker in the chat with "Show hidden part" and "Switch back to this version", and keep every hidden part, not just the last? Recommended: nothing is ever lost, and the marker keeps the chat readable.
10. In the rewind confirm step, add an optional, unticked "Also close the sessions opened after this point"? Recommended: the decision says sessions stay open, and this keeps that default while making clean-up one click.
11. Let the "Can reach" vault chips in the chat header open a menu to change reach during a chat? Recommended: the decision allows changing it later and the header is where you look.
12. Keep terminal chats in the same chat list, marked with a terminal icon and an "Open as a normal chat" button? Recommended: one list for all chats, and the strip makes their limits plain.
13. In the tray menu, list only chats that need you or are working, with "Show Conduit" and "New chat" below? Recommended: the tray is for what is happening now.
14. Add a "Start a chat about this asset" button on manual sessions? Recommended: it is the bridge from today's manual work into chats.
15. Make the trust grant reachable from the vault section (the "Not trusted" link) and from a paused chat ("Trust it instead")? Recommended: those are the two moments you want it.

## What was awkward on screen

- **"Asset sidebar" holds more than assets.** Credentials and documents are entries, not assets, per the glossary. The panel is labelled "Vaults" in the mockups.
- **"This asset in this chat" is a long button.** It fits on desktop but crowds the row. It may need a short label with the full text as a tooltip, or a second line.
- **Full auto as the starting mode.** Because a new chat starts in the last used mode, the New chat screen can open on Full auto with nothing but a "Last used" tag. On screen this looks too easy to miss.
- **"All open vaults" changes under you.** A chat set to reach all open vaults gains a vault as soon as you open one. The header and the New chat screen both need to say "includes vaults you open later", which is wordy.
- **Rewind keeps sessions open but hides their cards.** After a rewind, a session the agent opened in the hidden part is still live, but its card is gone from the chat. The "Open sessions" list and the tab strip are the only places left to find it. Question 10 is partly a fix for this.
- **No walk-up guard.** The accepted risk (window and screen lock keep trusted vaults open) has no visible sign anywhere. The tray says "3 vaults open", which is the only hint. Worth deciding if the window should show that too.
- **Terminal chats and the remote.** It is not decided what a phone sees of a terminal chat. The mockup does not claim either way.
- **Approvals from a notification.** Ticket 11 says the first answer wins between desktop and phone. A notification with Once / Deny can go stale if the phone answered first; it needs to update or vanish.
