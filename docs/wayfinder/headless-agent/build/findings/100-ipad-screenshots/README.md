# 100 iPad screenshots for the owner's approval (D16)

Five screenshots of the iPad two-column layout and the Chats section in Settings, from the live Columns UI suite
(`../101-run/`, `ChatsColumnsLiveUITests`) on 2026-12-09.

- Device: iPad Pro 13-inch (M5) simulator, iOS 27.2, light mode, Dev build (it shows the Dev Server section in Settings).
- Build: iOS integration branch `advenimus/headless-remote` at `f16963e` (built before the 1.3.0 version-bump merges, which change only version and signing). Desktop host: integration `9586bea6`, with the provider stand-ins.
- Content: two real desktop hosts on this Mac and a real relay and local Appwrite. Chat text comes from the stand-in Claude and Codex, so titles read "SAY first answer".
- Run: the suite passed on the second run (1 passed, 252 s). The first run's test process was killed after about 4 minutes with no app crash and the simulator found shut down; nothing was changed before the rerun.

| File | What it shows |
|---|---|
| `1-two-columns-chat-list-and-chat.png` | Landscape. Chat list on the left (Working now, Today, filter tabs, host name with Online, New chat, sidebar button), the open chat on the right with its Codex, Ask for changes and All open vaults chips |
| `2-approval-card-in-chat.png` | Landscape. A Claude chat asking to run `entry_info` on "Look at web-01.": the card offers Once, This asset in this chat and Deny in one row; the list stays beside it with the chat marked as needing you |
| `3-settings-chats-section.png` | Settings sheet, Chats section: Paired hosts (2) and Chat notifications (On), with the Face ID note |
| `4-settings-paired-hosts.png` | Paired hosts: two hosts with paired date and last use, Pair another host |
| `5-settings-chat-notifications.png` | Chat notifications: three switches (needs you, replied, done) and the privacy line |

The suite also saved the host menu, portrait one-column, host page, remove confirmation and after-remove shots; they are not kept here.

The suite's landscape screenshots come out sideways (the screenshot call returns the device's portrait buffer). Files 1 and 2 were rotated 90 degrees counter-clockwise to read normally; nothing else was changed.
