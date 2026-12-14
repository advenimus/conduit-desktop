# One chat experience on desktop and phone

Design only. Part A is the parity matrix. Part B is the design that closes every gap. Part C is the build plan.

**Removed by the owner on 2026-12-14:** Continue in the other provider, everywhere. A chat keeps its provider for life; switching models within the provider stays. The header button, the model menu's other-provider section in a started chat, the summary chip, the `continued` events and notes, and `chat.start` `continueFrom` are gone. Where this design still describes them below, it is marked removed.

Sources read: every file in desktop `src/components/chat/` and `src/components/chat-list/`, the chat parts of `electron/services/menu/app-menu.ts`, `src/lib/shortcuts.ts`, `electron/services/tray/` (tray menu, question notices, Needs you badge), `chat-model-menu.ts`, `chat-models.ts`, `chat-events.ts`, `docs/REMOTE_LINK.md`, `UI_PASS.md`, `GLOSSARY.md`. Phone (`advenimus/headless-remote`): every file in `ConduitiOS/Features/Chats/` and the chat models in `Packages/ConduitSync/Sources/ConduitChats/`. Codex's own request types were generated from codex-cli 0.177.4 to check model switching (below).

The older audit `chat-parity.md` is out of date in places. The desktop now has Stop, Copy, tool summaries and Thinking rows. The phone now has the model, effort, mode and reach pickers as header chips, plus the screenshots note.

---

## Part A. Feature parity matrix

Key: **H** hover only (invisible until the pointer is over it). **LP** long press only. **Missing** means the feature is absent. "By nature" means it can't exist on that device; the reason is given.

### A1. Starting a chat

| Feature | Desktop: how you reach it | Phone: how you reach it | Gap |
|---|---|---|---|
| New chat | Button at top of list; Cmd+N; header + icon; tray menu; File menu | Toolbar compose icon on host screen and in a chat's other-provider pick | Phone opens a modal form, desktop an empty chat in place |
| Start screen | Empty chat: "Chat with Claude", line, Claude/Codex switch, 3 examples | Form: message box, provider, model, mode list, reach list, Start button | Different screens. Phone has no examples |
| Provider not ready | Warning under the switch, Install steps, Check again, "Open a terminal to sign in"; Send off with reason | Missing (start fails with an error) | Phone gap |
| Carried provider | "Starting with Claude, like your last chat." | Missing | Phone gap |
| Model, effort | Model button in the box | Model row in the form | Same menu, different place |
| Approval mode | Pill in the box | Three-row list with "Last used" tag | Different control and words ("secret" vs "password") |
| Full auto warning | Orange strip under header | Orange box over Start, "Start in Full auto" button | Different words and place |
| Can reach | Pill in the box, popover | Section with toggles | Place differs |
| Don't use memory | Pill in the box | Missing | Phone gap |
| Summary of another chat | (removed by the owner on 2026-12-14: a chat keeps its provider for life) | | |
| Terminal chat | "Start in a terminal instead" | Missing | By nature: the terminal is on the computer |
| First send | Send; chat appears in place | Start chat; pushes the chat screen | Different |

### A2. Composer

| Feature | Desktop | Phone | Gap |
|---|---|---|---|
| Send | Round arrow button; Enter. Shift+Enter is a new line | Round arrow button; Return is a new line | No keyboard send on iPad with a keyboard |
| Stop | Send turns into Stop while a reply runs | Missing (link has `chat.stop`) | Phone gap |
| Pickers in a started chat | Model, mode, reach pills in the box | Chips under the title | Place differs |
| Draft per chat | Kept while you look at other chats | One draft per screen | Phone gap |
| Failed send | Red line above the box, Details fold, text goes back | Red line, no Details | Phone gap |
| Disabled when ended | "This chat has ended..." / "Continue the chat to send a message." | Never disabled | Phone gap |
| Continue button | Over the box for a chat that can carry on | Missing | Phone gap |

### A3. Header and chat actions

| Feature | Desktop | Phone | Gap |
|---|---|---|---|
| Name | Header; click to rename | Nav title, read only | Phone can't rename |
| State | Chip: Ready, Running, Needs you, Paused, Ended | Missing | Phone gap |
| Memory off tag | Tag beside the state | Missing | Phone gap |
| Continue in other provider | (removed by the owner on 2026-12-14: a chat keeps its provider for life) | | |
| New chat from a chat | Header + icon | Missing | Phone gap |
| Pin, archive, delete this chat | Only from the list row | Missing | Both lack it in the chat itself |
| Next / previous chat | Cmd+Alt+Down / Up; Window menu | Missing | By nature on iPhone; iPad with keyboard could have it |

### A4. Message actions

| Feature | Desktop | Phone | Gap |
|---|---|---|---|
| Rewind to here | **H** icon beside your bubble, only while the chat runs here and has not ended, off during a reply | **LP** on your bubble; a one-time tip says so | Owner never found the desktop one. Neither is visible |
| Copy your message | **H** icon beside the bubble | **LP** menu | Neither is visible |
| Copy agent reply | Select text by hand | Select text by hand | No Copy reply on either |
| Copy code block | Missing | Copy button on each block | Desktop gap |
| Right-click menu on a message | Missing | n/a | Desktop gap |
| Rewind dialog | "What goes back" / "What stays done" | Same words in a sheet | Same |
| Retry, edit a sent message | Missing | Missing | Same on both (rewind covers it) |

### A5. Transcript

| Row | Desktop | Phone | Gap |
|---|---|---|---|
| Your message | Grey bubble right; "context" line above when Conduit added some | Accent blue bubble; no context line | Colour; phone lacks context line |
| Agent reply | Full markdown | Full markdown, code blocks with Copy | Desktop lacks code Copy |
| Thinking | Sparkles, "Thinking", chevron opens text, live one pulses | Brain label, no text | Phone lacks text; icons differ |
| Tool row | Summary line, tool name under, red failure line, "Did not run", "Did not finish" | Summary line, name under; no failure line; "May not have finished" | Phone lacks failure line; words differ |
| Session card | Live picture, Take over, Hand back, click to show | Picture, opens a viewer, "Take over at <host>" | By nature: the phone never takes over by hand (`REMOTE_LINK.md`) |
| Screenshots | Inline, 30-day note with Got it | Saved pictures, same note with Got it | Same |
| Memory lines and notes | "Using N memories", saved/changed/forgotten/tidied, Undo, Keep, offer card | Missing (skipped) | Phone gap |
| Info and error notes | Centred line; Details fold | Label; no Details | Phone gap |
| Rewind marker | "Rewound at 3:04. N messages hidden.", Show hidden part, Switch back, still-open sessions with Close | "N messages hidden by a rewind" | Phone gap |
| Model, effort, mode, reach changed | Nothing shows | Nothing shows | Both lack a note |
| Working | "Claude is working" | "Working" | Words |
| Stopped | "Stopped." note | Shows if the event comes | Same |
| Earlier messages | All loaded | "Show earlier messages" button | Phone pages by nature (link limit) |

### A6. Questions (approvals)

| Feature | Desktop | Phone | Gap |
|---|---|---|---|
| Where | Card at the end of the transcript; "Waiting for your OK" bar when off screen | Docked strip over the box, up to 360pt | Place differs |
| Content | Title; Action, Asset, Vault, Why rows | Action text, one context line | Phone lacks Why and Vault rows |
| Buttons | Allow once, This asset, Deny. Always-ask: Deny filled | Same labels; always-ask puts Deny first; Face ID on Allow once | Order differs |
| Deny note | Inline field, Back, "Deny with this note" | Alert with a field | Different |
| Answered | Card leaves | Card leaves; result line stays in Needs you | Phone keeps a record in Needs you |
| Needs you list | Tab in the list; Cmd+Shift+U; View menu | Segment on host screen; across hosts on the Hosts screen | Same idea |
| External agent questions | Dialog over the window | Answered in Needs you | Phone better; by nature on desktop |

### A7. Paused and ended

| Feature | Desktop | Phone | Gap |
|---|---|---|---|
| Paused banner | Title, what closed, what will be asked again, Continue, Unlock, Trust it instead | One info note in the transcript | Phone gap |
| Ended | Box off, Continue when it can carry on | Box stays on | Phone gap |
| Host away, needs unlock, plan | n/a | Own screens and banners | By nature |

### A8. Chat list

| Feature | Desktop | Phone | Gap |
|---|---|---|---|
| Groups | Working now, Pinned, Today, Yesterday, Earlier | Same | Same |
| Archived | Foot row folds open | Group, always shown | Small |
| Search | Search box, matches inside chats, snippet with match in bold | Missing | Phone gap |
| Tabs | All / Needs you (count) | All / Needs you (count) / Scheduled | Scheduled placed differently |
| Row | Provider logo, title, time or state at right, snippet or "From <schedule>" | Activity icon, title, "Claude · 3:04 · Ran late" | Layout differs |
| Pin, Archive | **H** icons on the row; More menu | Missing | Phone gap; desktop hover only |
| Rename, Delete | More menu (also **H**) | Missing | Phone gap |
| Right-click a row | Missing | n/a | Desktop gap |
| A chat's open sessions | Fold row under the chat | Missing | By nature: phone sees pictures only, in the chat |
| Refresh | Live | Live, plus pull to refresh | Fine |
| Two columns | n/a | iPad: list and chat side by side, host switcher | By nature |

### A9. Scheduled chats

| Feature | Desktop | Phone | Gap |
|---|---|---|---|
| See them | Foot row slides the Scheduled view up | Scheduled segment | Place differs |
| On/off, Run now | Switch on the card; Run now on hover | Pause, Resume, Run now buttons | Run now hover only on desktop |
| Run history | 5 runs, "Show all N runs", result per run | Runs as rows | Phone lacks result per run and Show all |
| Create, change, delete | Yes | Refused ("Set up ... on the computer itself.") | By design, keep |

### A10. Notifications, badges, keys

| Feature | Desktop | Phone | Gap |
|---|---|---|---|
| A question waits | Notification with Allow once, Deny, Open chat (Open to answer when long or always-ask) | Push "Your agent needs you"; press and hold to read, Once and Deny | Phone says "Once" in places; should be "Allow once" |
| Reply finished | Missing | Push "Your agent replied" (chats the phone sent to) | Desktop gap |
| Scheduled run done | Missing | Push "Your agent is done" | Desktop gap |
| Notification settings | Missing | Kinds to hear: needs, replied, done | Desktop gap |
| Count badge | Dock, taskbar, Show chats button | Chats button and entry row; no app icon badge | Phone gap: app icon badge |
| Tray / home | Tray menu: Needs you, Working now, New chat | Missing | Optional: Home Screen quick action "New chat" |
| Keyboard | Cmd+N, Cmd+Shift+U, Cmd+Alt+Up/Down, Enter | None | iPad with keyboard gap |

### A11. Model switching (owner: "we should be able to switch models mid chat")

| | Desktop | Phone |
|---|---|---|
| Claude chat, another Claude model | Works from the model button; no note in the chat | Works from the chip; no note |
| Codex chat, another Codex model | Refused: "A Codex chat keeps the model it started with." | Same |
| Effort mid chat | Works for both providers | Works |
| Other provider | (removed by the owner on 2026-12-14: a chat keeps its provider for life) | |

Codex can switch: its `turn/start` takes `model` ("Override the model for this turn and subsequent turns") and it offers `model/list` (checked in types generated from codex-cli 0.177.4). Conduit already sends `effort` this way (`codex-app-server.ts` `startTurn`). So the Codex refusal is Conduit's own choice, not a limit, and can go.

---

## Part B. The design

### Ten decisions

1. **Chat settings live in the message box on both.** The phone's chips move into the composer's bottom row, matching the desktop. The header keeps name, state, New chat (Continue in was removed by the owner on 2026-12-14).
2. **New chat is the empty chat screen on both.** The phone's modal form goes. The first Send starts the chat in place.
3. **One model menu, the desktop's.** The host already builds it for both. Phone: native `Menu` with submenus. Reach: sheet on phone, popover on desktop.
4. **Switch models mid chat on both providers, from the same button.** It takes effect on the next message. The chat shows "Switched to Opus." Another provider means a new chat; the carried summary was removed by the owner on 2026-12-14.
5. **Every message gets a visible "..." menu on both.** It holds Copy and Rewind to here (and Copy reply on agent replies). The phone also opens it on long press, the desktop on right-click. Nothing is hover only.
6. **Questions sit in the transcript on both.** A "Waiting for your OK" bar shows when the card is off screen. Same rows, same button order, inline deny note.
7. **List actions are visible on both.** Desktop rows keep hover icons but also get right-click. Phone rows get swipe actions and a long-press menu. Both get the same items.
8. **The host writes the words.** Mode hints, examples, paused banner, question titles and "why" lines come from the host.
9. **Change notes in the transcript.** A faint line when model, effort, mode or reach changes after the first message, on both.
10. **Notification kinds match.** The desktop gets the phone's three kinds (needs you, replied, done) and a setting. The phone gets an app icon badge and "Allow once" wording everywhere.

### B1. Starting a chat

Both open the same screen: header "New chat", start view in the middle, composer at the bottom.

**Entry:** desktop as today. Phone: compose icon in the host's toolbar and in a chat's toolbar. iPhone pushes the screen; iPad opens it in the right column. No sheet.

**Start view, in order (both):**
1. Chat icon, "Chat with Claude".
2. Desktop: "Claude runs on your own install and can use only Conduit's tools." Phone: "Claude runs on Studio Mac with your own sign-in and can use only Conduit's tools."
3. "Starting with Claude, like your last chat." when carried.
4. Claude / Codex switch.
5. Provider notice when the program is missing, too old or signed out. Phone: same title, "Fix this at the computer.", Check again.
6. Three examples from the host: "List my SSH hosts", "Open a host and check its disk space", "Find the login for my router". A tap fills the box.
7. Desktop only: "Start in a terminal instead".

**Full auto:** the orange strip under the header on both: "Actions run without asking. Always-ask actions still ask." The mode pill is orange. The phone's "Start in Full auto" button goes.

**From another chat:** (removed by the owner on 2026-12-14: a chat keeps its provider for life).

**Composer pills on a new chat, left to right (both):** model, approval mode, Can reach, Don't use memory; Send at the right. The phone row scrolls sideways and keeps every word except the provider name (logo plus model, as on a narrow desktop box). The "Last used" tag goes; the tick shows it.

**First send:** phone sends `chat.start` with provider, model, effort, mode, reach, `memoryOff`, text (`continueFrom` was removed by the owner on 2026-12-14). The screen keeps its place and takes the chat's id; no push animation.

**Link:** `host.info newChat` adds `modes` (`[{value,label,hint}]`), `examples`, `blocked` (per provider `{title}` or null), `memory` (`on` / `off_settings`). `chat.start` adds `memoryOff`.

### B2. Header (both)

| Part | Desktop | Phone |
|---|---|---|
| Name | Click to rename | Tap the title to rename (native title rename) |
| State | Chip: Ready, Running, Needs you, Paused, Ended | Second line under the title, same words |
| Memory | "Memory off" tag | On the second line: "Running · Memory off" |
| Right | New chat, "..." (Continue in removed by the owner on 2026-12-14) | Same two in the toolbar |

The header "..." (new on both) holds: Rename, Pin, Archive, and on desktop Delete. (Continue in was removed by the owner on 2026-12-14.)

**Link:** `chat.settings` adds `status`, `continuable`, `memory` (`on`, `off_chat`, `off_settings`), `title`. New `chat.mark` `{chatId, name?, pinned?, archived?}`.

### B3. Composer (both)

Box on top. Bottom row: model, mode, reach, Send at right. While a reply runs, Send becomes Stop in place and the box stays typeable.

| State | Box | Button | Above the box |
|---|---|---|---|
| Ready | "Message Claude" | Send | |
| Running | typeable | Stop | |
| Needs you | typeable | Stop | Waiting bar if the card is off screen |
| Paused | "Message the agent. It stays paused until you continue." | Send (continues with it) | Paused banner |
| Ended, can carry on | off, "Continue the chat to send a message." | Send off | Continue |
| Ended | off, "This chat has ended. Start a new chat to go on." | Send off | |

Phone adds Stop, these rules, a draft per chat, the Continue button, a red failure line with Details, and on iPad with a keyboard Cmd+Return to send and Cmd+N for New chat.

**Link:** new `chat.continue` `{chatId}`.

**Paused banner (both):** same title and lines, from the host: "Paused because Conduit closed" or "Paused because Work is locked", the sessions line, the approvals line, "Nothing restarts by itself.", "Or type a message first to change the plan." Desktop keeps Unlock Work and Trust it instead. Phone shows "Unlock Work at the computer to carry on." in their place; Continue shows once the vault is open. **Link:** `chat.settings.paused` `{title, lines[], vault: {name, open}|null}`, built by a pure host module moved out of `ChatPausedBanner.tsx`.

### B4. The model selector

**Button (both):** provider logo, "Claude · Sonnet", " · High" only when not the default effort, chevron. Phone: the logo replaces the CPU icon.

**Menu, top to bottom (both):** logo and provider name; current models (name, one line, tick); the provider's note; divider; Effort (value at right; opens the hint, Default (Claude only), Low, Medium, High, Extra high, Max, with "Recommended" and "Uses limits fastest"); More models (when there are older ones); divider; the other provider (logo, name; opens its models and its note); "Signed in with Claude Max".

**How it opens:** desktop popover, 288px wide, up to 416px tall, scrolls, side menus on hover, click, Enter, Space or Right. Phone: native `Menu` from the composer button, opening upward; Effort, More models and the other provider as submenus; tags as the second line.

**Switching mid chat (both):**
- Any model of the chat's own provider, any time the chat runs, also while a reply runs. It takes effect from the next message.
- The chat adds a faint note: "Switched to Opus." While a reply runs: "Switched to Opus. The reply that is running finishes on Sonnet."
- Effort: "Effort set to High." Same rules.
- Codex chats switch too: the host passes the model with the next turn and lists Codex's models from `model/list`. The note "A Codex chat keeps the model it started with" goes.
- Picking a model of the other provider in a started chat, the summary, and the pointers between the two chats: (removed by the owner on 2026-12-14: a chat keeps its provider for life). A started chat's menu lists only its own provider.

**Before and after the start:**

| | New chat | Started chat |
|---|---|---|
| Own models | Starting list (Default, Opus, Sonnet, Haiku; Codex's list) | Live list; older ones under More models |
| Effort | Changes | Changes; off once ended |
| Other provider | Switches this new chat | (removed by the owner on 2026-12-14: a chat keeps its provider for life) |
| Provider switch in start view | Yes | Gone |
| Mode, reach | Change | Change until ended, with a note: "Approval mode: Full auto.", "Can reach: Work, Lab." |
| Memory | "Don't use memory" pill | Fixed; header tag |

**Approval mode pill (both):** "Ask", "Ask for changes", "Full auto" (warning colour), shield icon. Opens a list, each with a hint line and a tick. Desktop: the native select becomes a menu like the model menu (live suites that drive the select change with it). Hints from the host: "Every action needs your OK, even looking." / "Looking is free. Changing things needs your OK." / "Acts freely. Still asks before showing a secret, deleting an entry, or typing a secret somewhere else."

**Reach pill (both):** vault icon, "Can reach", names, chevron. All open vaults ("Includes vaults opened later"), a tick per vault, "Not open" tag, "A chat needs at least one vault." Desktop popover; phone half-height sheet.

**Link:** `chat.settings` adds `modes`. Change notes come from the `model`, `effort`, `approval_mode` and `vault_reach` events both apps already get; the rule and words go in `REMOTE_LINK.md` with vectors. New event `continued` (`{from|to: chatId, provider}`) for the two pointers.

### B5. Message actions (both)

- **Your message:** a small "..." button under the bubble's corner, always visible in a faint colour (the desktop's hover icons go). Menu: Copy, Rewind to here. Phone: the same menu also on long press. Desktop: also on right-click.
- **Agent reply:** a "..." at the end of the reply once it is done. Menu: Copy reply (as markdown). Same long press and right-click.
- **Code block:** Copy button on each block, on both (desktop adds it).
- **Rewind to here, when it can't run:** shown but off, with the reason as its hint: "Wait for the reply to finish" or "This chat no longer runs here, so it can't go back." (Today the desktop hides it entirely in those cases.)
- **The one-time tip** (phone has it today) moves to both: "Rewind a chat. Use the ... on one of your messages to go back to before it." with a close x.
- **Rewind sheet / dialog:** same as today on both.

### B6. Transcript rows (both)

| Row | Both show | Phone changes | Desktop changes |
|---|---|---|---|
| Your message | Neutral bubble right; context line above when Conduit added some; "..." | Neutral fill; context line | "..." in place of hover icons |
| Agent reply | Markdown, code blocks with Copy; "..." when done | none | Code Copy |
| Thinking | Brain icon, "Thinking", chevron opens text when shared, live one pulses | Read `thinking_delta`, add chevron and text | Brain in place of sparkles |
| Tool row | Summary line, name under, red failure line, "Did not run", "Did not finish"; opens to output, else input | Failure line; "Did not finish" (was "May not have finished"); trim leading spaces | none |
| Session card | Card after the call that opened it | none (no take over, by design) | none |
| Memory | "Using N memories", notes with Undo and Keep, offer card | Show all. Offer: "Not now" works; in place of Create, "Create the vault at the computer." | none |
| Notes | Centred faint line; error in red with Details | Split on the `"\n\nDetails: "` marker | none |
| Change notes | "Switched to Opus." etc. | New | New |
| Rewind marker | "Rewound at 3:04. N messages hidden.", Show hidden part, Switch back | Same words, Show, Switch back | none |
| Working | "Claude is working" | Was "Working" | none |

**Link:** new `chat.switch_back` `{chatId, part}`; `memory.undo`, `memory.keep`, `memory.offer_decline`; memory events no longer "skipped"; the Details marker documented.

### B7. Questions (both)

- At the end of the transcript; "Waiting for your OK" (count when several) above the composer when the card is under half on screen; tap scrolls to it. The phone's dock goes.
- Title from the host; rows Action (whole text, scroll box, "This is long..." line), Asset, Vault, Why.
- Normal: buttons in the order Allow once, This asset, Deny, with Allow once filled. Always-ask: Deny comes first and is filled, and "Always asks, in every approval mode." Phone adds "Allow once needs Face ID or your passcode." and the Face ID icon. Phone stacks them when they don't fit.
- Deny: the buttons turn into a field "Optional: tell the agent why", Back, "Deny" / "Deny with this note". The phone's alert goes.
- Answered: the card leaves on both. The phone's Needs you list keeps its result line.
- Every place says "Allow once", including the phone's notification buttons (today "Once").

**Link:** each question adds `title` and `why`.

### B8. Chat list (both)

| | Desktop | Phone |
|---|---|---|
| Top | New chat, search, tabs All / Needs you (count) | Toolbar New chat, native search, segments All / Needs you (count) |
| Groups | Working now, Pinned, Today, Yesterday, Earlier | Same |
| Archived | Foot row "Archived N" folds open | Last section, folded, "Archived N" |
| Scheduled | Foot row slides the view up | Row at the end, "Scheduled N", pushes the screen |
| Row | Logo; clock and "Ran late" before the title; state or time at right; snippet or "From <schedule>" | Same (was activity icon and "Claude · 3:04") |
| State at right | Spinner, "Needs you" (warning), "Paused", or time | Same |
| Actions | Hover icons Pin, Archive, "..."; right-click opens the same menu (new) | Swipe right: Pin. Swipe left: Archive. Long press: the same menu |
| Menu items | Pin, Archive, Rename, then Delete | Pin, Archive, Rename |
| Empty | "No chats yet" / "No chats match" | Same |

Delete stays at the computer: a chat is the record of what an agent did on your machines, and the phone can't bring one back.

Scheduled on both: Run now visible on the card (not hover only on desktop); the phone shows each run's result and "Show all N runs".

**Link:** `chats.list` adds `scheduleName`; new `chats.search` `{query}` answers `[{chatId, snippet}]`.

### B9. Notifications and badges

- Desktop gains "Your agent replied" (a chat you sent to finished while the window is not in front) and "Your agent is done" (a scheduled run finished), plus a Notifications group in Settings, Chats and agents, with the phone's three choices. Default: needs you on, the other two off.
- Phone gains a Needs you count on the app icon.
- Optional: a "New chat" Home Screen quick action on the phone, matching the desktop tray's New chat.

### B10. Shared icons

`chat-icons` owns the names; it had no table in the repo yet. Concept and one shape each:

| Concept | Shape | Desktop today | Phone today |
|---|---|---|---|
| Claude, Codex | Provider logos | logos | CPU icon; add logos |
| New chat | Pencil on square | plus | compose |
| Message menu, more | Three dots | ellipsis | add |
| Rename | Pencil | pencil | none |
| Pin, Unpin | Pin, filled pin | pin, pinFilled | none |
| Archive / Unarchive | Box / box with arrow up | archive / restore (clash) | none |
| Delete | Trash | trash | none |
| Needs you | Raised hand | lock (clash with vault lock) | hand.raised |
| Always-ask | Shield with lock | shieldLock | red hand |
| Vault locked | Lock | lock | lock |
| Running | Spinner | spinner | bubble; use spinner |
| Paused | Pause circle | history | pause.circle |
| Rewind | Clock turning back | restore (clash) | U-turn arrow |
| Undo | U-turn arrow | restore | none |
| Thinking | Brain | sparkles (clash with memory) | brain |
| Memory / memory off | Sparkles / eye with slash | same | none |
| Tool | Wrench | tool | none |
| Done, failed, did not finish, did not run | Green check, red circle X, stop square, no entry | faint check, circleX, playerStop, ban | green check, red X, question mark, hand slash |
| Approval mode | Shield with check | none | checkmark.shield |
| Can reach | The app's vault mark | database | open lock (clash) |
| Send / Stop | Arrow up / filled square | arrowUp / playerStopFilled | arrow.up.circle.fill / add |
| Copy | Two sheets | copy | doc.on.doc |
| Scheduled run | Clock | clock | calendar; use clock |
| Change note | Small arrows swapping | new | new |

---

## Part C. Build plan

Six packages. WP1, WP2 and WP6 start at once. File owners are listed so no two packages edit the same file at the same time.

**WP1. Link additions** (desktop host; Opus)
- Files: `electron/services/remote/*` (requests, `remote-chat-settings.ts`, vectors), `electron/ipc/remote-chats.ts`, new pure module for paused-banner words (and `ChatPausedBanner.tsx` imports it), `docs/REMOTE_LINK.md`.
- Adds: `host.info newChat` modes, examples, blocked, memory; `chat.start memoryOff`; `chat.settings` status, continuable, memory, title, modes, paused; `chat.continue`; `chat.mark`; `chat.switch_back`; `chats.search`; `chats.list scheduleName`; question `title`, `why`; `memory.undo`, `memory.keep`, `memory.offer_decline`; the Details marker and change-note rules. Each goes through the desktop's own code and the action log.
- Depends on: nothing. Check: `/verify-pairing`.

**WP6. Model switching mid chat** (desktop host; Opus)
- Files: `electron/services/ai/codex/*` (model on `turn/start`, `model/list` for choices), `electron/services/chats/chat-models.ts`, `chat-model-menu.ts` (drop the keeps-model note, new other-provider note), `chat-events.ts` (change notes and the `continued` event in the reducer, so the desktop shows them with no view change), `chat-host.ts` (record `continued` on both chats), vectors for the note words.
- Depends on: nothing. Check: `/verify-chats`, `/verify-agents`.

**WP2. Desktop alignment and shared icons** (desktop, plus new phone files only; Sonnet)
- Files: `src/lib/icons/packs/*` (brain, hand, archive-up, rewind), `src/components/chat/ChatMessages.tsx` ("..." message menus, right-click, Rewind shown-but-off, status colours), `ThinkingRow.tsx`, `ChatModeControl.tsx` (menu with hints), `ChatView.tsx` (header "..."), `ChatWaitingBar.tsx`, `ChatQuestionCard.tsx` (icons), `src/components/ai/blocks/TextBlock.tsx` (code Copy), `src/components/chat-list/ChatRow.tsx` (right-click), `ScheduledChatCard.tsx` (Run now visible), `src/lib/approvalModes.ts`, a desktop notifications module and its Settings row, the live suites that drive the mode select and the hover icons. Phone: new `ConduitiOS/Features/Chats/ChatIcons.swift` and the logo assets.
- Depends on: `chat-icons`' table; WP1 for the host-sent mode hints (it can ship with local words first).

**WP3. Phone chat screen: start in place, composer, header** (phone; Opus)
- Files: `ChatThreadScreen.swift`, `ChatHeaderChips.swift` (becomes the composer pills), `NewChatView.swift` (becomes the start view), `ModelPickerViews.swift`, `ChatsEntryPoints.swift` and `ChatsHome.swift` (new-chat route, app icon badge), the toolbar of `HostChatsScreen.swift`, `ConduitChats` `NewChatModel` and `ChatSettingsModel`.
- Covers: B1, B2, B3, B4 on the phone, iPad keys.
- Depends on: WP1, WP6 (Codex switching shows once the host allows it), WP2's `ChatIcons.swift`.

**WP4. Phone transcript, message actions and questions** (phone; Sonnet, high effort)
- Files: `TranscriptItemView.swift`, `ChatRewindViews.swift` ("..." menus, tip words), `ChatMarkdownView.swift` (Copy reply), `QuestionCard.swift`, `QuestionActionText.swift`, `ChatQuestionsStrip.swift` (becomes the waiting bar), new `ChatMemoryNotes.swift`, `ConduitChats` `Transcript.swift` (memory events, thinking text, Details, change notes, `continued`), `QuestionAnswers` and the notification button words.
- Covers: B5, B6, B7 on the phone.
- Depends on: WP1, WP6. Its last step (cards at the end of the transcript, bar above the box, in `ChatThreadScreen.swift`) waits for WP3 to merge.

**WP5. Phone chat list and scheduled** (phone; Sonnet, high effort)
- Files: `ChatListSections.swift`, `HostChatsContent` in `HostChatsScreen.swift`, `ScheduledChatsSections.swift` (own pushed screen, run results, Show all), `ConduitChats` `HostChatsModel` and `ChatRow`.
- Covers: B8 and the phone side of scheduled.
- Depends on: WP1; edits `HostChatsScreen.swift` after WP3 merges (or WP3 first moves `HostChatsContent` to its own file).

Each package appends its own rows to `docs/FEATURES.md` and `UI_PASS.md`. The owner's one UI pass comes after WP3 to WP5.

## Addendum: iPad (owner, 2026-12-13)

On iPad at regular width the chat looks closest to the desktop:
- Chat list in a sidebar on the left, the open chat on the right (split view). With no chat open, the right side shows the start view.
- The transcript and composer keep a max reading width like the desktop chat column; user bubbles cap at 80%; wide code and tables scroll inside it.
- Picker pills in the composer open popovers anchored to the pill, not full sheets.
- Keyboard: Return sends, Shift+Return adds a line, Cmd+N starts a chat, Esc stops a running reply where the desktop does. Message "..." menus also open on right-click with a trackpad or mouse.
- Portrait, landscape, Split View and Stage Manager widths are checked; compact widths use the phone layout.
- WP3 owns the split view and composer, WP4 the transcript widths and context menus, WP5 the sidebar list.
