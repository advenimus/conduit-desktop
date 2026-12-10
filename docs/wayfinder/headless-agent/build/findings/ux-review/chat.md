# UX review: the chat area

Review only. Nothing here was fixed. Branch `build/ux-review-chat`, built from `advenimus/headless-remote` at 59aa1858.

## How it was done

- The real app, driven by the live harness (`scripts/verify/ux-review/`, not shipped, local mode, no Appwrite).
- Provider stand-ins only. No real Claude Code or Codex ran.
- Four passes: 1440x900 and 1024x700 (the app's minimum width), each in light and dark.
- Screens walked: empty start view, Claude chat with tool rows and approval cards, Codex chat (working and streaming), Ask, Ask for changes and Full auto cards, Needs you, chat list (group, pin, rename, archive, search, delete), rewind (confirm, hidden part, switch back), session cards (Take over, Hand back, closed), vault reach chips and picker, paused after a restart, paused by a vault lock, scheduled chats (empty, dialog, list, an agent asking to create one), Settings AI, a terminal chat, and provider errors (Claude not installed, Claude too old, Codex signed out, a turn that ended in an error).
- Skipped on purpose, as asked: model choice before the first message, top bar padding, the provider switch in the header.
- Contrast was measured, not eyeballed: every text node in the Chat tab, light and dark, is at least 4.8:1 (WCAG AA). So there are no contrast findings. Meta text is 11px, which is small but legible.
- Keyboard: walked the Tab order of the start view, a running chat and the chat list. Every stop showed a 1px blue ring, or a border highlight for text boxes. Row actions (Pin, Archive, More) become visible on keyboard focus. No findings.

Counts: 1 broken, 7 confusing, 10 rough, 6 polish (24 in all).

Screenshots are beside this file, named `chat-cNN-...`. The size and mode are in each name.

## Findings, worst first

### C1 - broken - Header controls fall off the edge when something opens beside the chat
- Screen: chat header, after Take over or Open in tab on a session card (any split).
- What is wrong: the chat pane drops to about 440px (normal window) or 370px (small window). The header does not wrap. The model picker shrinks to an empty chevron, the approval mode box runs past the pane, and Continue in Codex and New chat (+) sit 150 to 250px beyond the edge where nobody can reach them. Measured in the live DOM: header 438px wide, scroll width larger, New chat 181px past the edge.
- Screenshots: `chat-c01-header-overflow-split-normal-dark.png`, `chat-c01-header-overflow-split-small-dark.png`.
- Suggested fix: let the header wrap to a second row under about 560px wide, or collapse model, mode and reach into one "Chat settings" menu at that width. Keep New chat and Continue in always visible. `src/components/chat/ChatView.tsx` Header is a single `flex` row with no wrap and non-shrinking selects.

### C2 - confusing - A missing or too-old Claude or Codex is only found after you type and send
- Screen: start view, then the line above the message box.
- What is wrong: Settings, AI already knows (it says "Not installed" or shows the old version), but the start view looks normal. You type a message, press Send, and only then a 12px red line appears above the box: "Claude Code is not installed on this computer. Install Claude Code, then run `claude` in a terminal once to sign in." The backticks show as literal characters. The line sits at the bottom edge, far from the Claude/Codex picker. A first-time user will wonder if Send is broken.
- Screenshots: `chat-c02-claude-missing-normal-dark.png`, `chat-c02-claude-too-old-normal-light.png`, `chat-c02-settings-knows-normal-dark.png`.
- Suggested fix: use the same check Settings uses and show a Callout (the component the app already uses in `SavedChatsNotice`) in the empty state, under the provider picker, as soon as the chosen provider is missing or too old. Disable Send with a reason. Keep the line above the box only for errors that happen after sending. Drop the backticks or render them as code.

### C3 - confusing - New scheduled chat: Create seems to do nothing, and a stale error stays
- Screen: New scheduled chat dialog.
- What is wrong, two parts:
  - The validation message ("Name the scheduled chat.") is drawn after the last field. In a 1024x700 window the dialog scrolls and the message is below the fold, so only a sliver of red shows. Create looks dead.
  - After you fix the field the message stays until the next submit (`setError(null)` only runs on submit).
  - Required fields have no marker, and the Name field is not highlighted when it is the problem.
- Screenshots: `chat-c03-schedule-error-hidden-small-light.png`, `chat-c03-schedule-error-stale-normal-dark.png`.
- Suggested fix: validate per field with the inline error that `FormField` supports, clear it on change, and scroll the first problem into view. Keep the Callout for server errors only.

### C4 - confusing - The same answer is called "Once" in the chat and "Allow once" in the dialog, and Deny changes colour
- Screen: always-ask cards, Needs you items, the "Allow an external agent's action?" dialog.
- What is wrong: the chat card, the Needs you view and the notices say Once. The window dialog for external agents says Allow once. Same action, two names. Also in an always-ask chat card Deny is the blue primary button and Once is plain, but in the always-ask dialog Allow once is primary and Deny is plain. The same kind of question has opposite emphasis depending on where it appears.
- Screenshots: `chat-c04-once-card-normal-dark.png`, `chat-c04-once-vs-allow-once-dialog-normal-dark.png`.
- Suggested fix: pick one label (Allow once reads better to a new user) for all three places, and use one rule for which button is primary on an always-ask question. `ChatQuestionCard.tsx`, `NeedsYouView.tsx` and `ApprovalDialog.tsx` each set their own.

### C5 - confusing - Settings, AI contradicts the chat, uses old words, and buries the provider status
- Screen: Settings, AI.
- What is wrong:
  - "Default Engine ... when opening the AI panel. You can switch anytime in the chat header." There is no AI panel any more, and the chat header says the provider is fixed for a chat.
  - "Providers on this computer" (the part that says installed, version, signed in, and what to do) is at the very bottom of a long tab, under screenshots, MCP setup and font size.
  - The external agent text is dense and jargon-heavy ("under the external agent approval mode ... Terminal chats work with this off, because Conduit starts them itself").
- Screenshots: `chat-c05-settings-ai-top-normal-dark.png`, `chat-c05-settings-ai-providers-normal-dark.png`.
- Suggested fix: rename to "Default for new chats", say "Applies to new chats. A chat keeps its provider.", and move Providers to the top of the tab. Split the external agent paragraph into one sentence plus a help link. Text is in `src/components/settings/tabs/AiTab.tsx` (line 82 for the first one).

### C6 - confusing - A chat that ended in an error dumps provider text and then contradicts itself
- Screen: a chat after a failed turn.
- What is wrong: the raw provider error is shown in full ("Resume rejected by --resume-drops-turn: resuming at 0000... entry 4 [type=user, uuid=...]"). Under it: "Claude stopped. Start a new chat to go on." But there is also a Continue button, and the box says "Continue the chat to send a message." The header says Ended while offering Continue. The recording is constructed, but the app prints whatever the provider says.
- Screenshot: `chat-c06-ended-error-normal-dark.png`.
- Suggested fix: show one plain line ("Claude stopped working on this chat.") with the provider detail folded behind "Details". Make the next step one instruction: Continue if it can, otherwise Start a new chat. `STOPPED` and `ENDED` are in `electron/services/chats/claude-chat.ts`.

### C7 - confusing - Codex with an expired sign-in shows an internal settings error
- Screen: Codex chat, first message.
- What is wrong: "Codex did not take Conduit's settings for this chat, so the chat did not start: approvals go to "auto_review", not to you." A user reads that as a Conduit bug, with no hint to sign in. Reproduced with the real-provider `signed-out` recording. If the real flow differs, the check that blocks the start still has no plain-language fallback.
- Screenshot: `chat-c07-codex-signed-out-normal-dark.png`.
- Suggested fix: when the account check says signed out, say "Codex is signed out. Run `codex login` in a terminal, then send again." before the settings check, using `providerHelp` (`SIGN_IN` text already exists).

### C8 - confusing - The Scheduled list hides when the next run is, and an empty list explains nothing
- Screen: chat list, Scheduled.
- What is wrong: each row is "Every Monday at 9:00 AM. Next run De..." in the 270px list. The cut-off part is the answer to "when does it run next". At 1024px it still cuts ("Next run Dec 1..."). The only way to read it is the tooltip. An empty Scheduled group is a small heading and a button with no explanation of what a scheduled chat is.
- Screenshots: `chat-c08-scheduled-row-small-dark.png`, `chat-c08-scheduled-empty-normal-dark.png`.
- Suggested fix: two lines per row, name then "Next: Mon Dec 14, 9:00 AM" (repeat rule in the tooltip). In the empty state add one sentence, for example "Run a chat on a timer, like a nightly check." Use `EmptyState` as the chat list does.

### C9 - rough - Every user message wraps too early
- Screen: any chat with your own messages.
- What is wrong: bubbles break at about 80% of their own text width, so "Call echo with hello." (needs 145px on one line) wraps in a 135px bubble, "Look at web-01." wraps mid-token as "web-/01.". Measured: the row is 169px wide inside a 760px column. Longer messages stop at about half the column.
- Root cause: `max-w-[80%]` is on the bubble paragraph, but its parent row is `self-end` and shrinks to fit. The percentage is of a width that depends on the bubble, so it settles at 80% of the text. (`src/components/chat/ChatMessages.tsx`, `UserMessage`, lines 79 and 84.)
- Screenshot: `chat-c09-bubble-wrap-normal-dark.png`.
- Suggested fix: put `max-w-[80%]` on the row (the `group` div) and `max-w-full` on the bubble. One class move, no layout change elsewhere.

### C10 - rough - The header packs eight controls into one row, so words get cut to fragments
- Screen: chat header.
- What is wrong: with a chat open at 1440x900 the pane is about 880px (both side panels are open). "Signed in with Claude subscription" is squeezed to 40px and reads "Signe...". At 1024x700 it is "S..." and the model picker reads "Defau" or "Default mo". A cut-off word with no meaning is worse than no word.
- Screenshots: `chat-c10-header-truncation-normal-dark.png`, `chat-c10-header-truncation-small-dark.png`.
- Suggested fix: hide the sign-in text under a width (keep a small account icon with the full text as a tooltip, or move it to the Settings row where it already appears). Give the model select a fixed min width. Related to C1.

### C11 - rough - You cannot tell which chat you are in
- Screen: chat header, Needs you view.
- What is wrong: the pane title is always "Chat" (or "New chat"). The chat's name only shows in the list, so with the list collapsed (it can be) there is no name anywhere. In Needs you the bold line of each question is the chat's first message ("Look at web-01.") while the question under it is something else ("Delete the credential?"). Chat names are the raw first message cut at about 30 characters.
- Screenshots: `chat-c11-needs-you-item-normal-dark.png` (also the headers in C9 and C10).
- Suggested fix: show the chat name in the header (click to rename, since Rename already exists). In Needs you make the question the bold line and the chat name a small caption.

### C12 - rough - Pin and Archive only appear on hover, and the More menu leaves them out
- Screen: chat list rows.
- What is wrong: Pin and Archive show as tiny icons only while hovering or focusing a row, over the time stamp. The More menu has Rename and Delete only, so the menu does not list everything you can do. On a trackpad tap or a screen reader the actions are hard to find. (Keyboard works, the icons appear on focus.)
- Screenshots: `chat-c12-hover-actions-normal-dark.png`, `chat-c12-more-menu-normal-dark.png`.
- Suggested fix: add Pin and Archive to the More menu (with the same icons), keep the hover icons as shortcuts.

### C13 - rough - A failed or refused tool call shows only a red icon until you open it
- Screen: tool rows in the transcript.
- What is wrong: the row says `entry_list` with a small red circle. The reason ("This chat cannot reach the vault "Clinic" ...") is inside the collapsed row. The agent's next sentence usually repeats it, but not always.
- Screenshot: `chat-c13-failed-tool-row-normal-dark.png`.
- Suggested fix: for error and refused calls, show the first line of the output beside the icon, in danger colour, like "Did not finish" is shown for cut-off calls.

### C14 - rough - Dim Rewind icons appear on every message while a reply is running
- Screen: transcript while the agent works or a question waits.
- What is wrong: the Rewind button is meant to be invisible until hover (`opacity-0`). While busy it is disabled, and the base `disabled:opacity-40` wins, so a faint circular arrow shows beside each of your messages and disappears again when the reply ends.
- Screenshot: `chat-c14-disabled-rewind-normal-dark.png`.
- Suggested fix: when disabled, keep it at `opacity-0` unless hovered, and keep the "Wait for the reply to finish" tooltip for the hover case.

### C15 - rough - The terminal chat note is a run-together block of small grey text
- Screen: a chat started with "Start in a terminal instead".
- What is wrong: three lines of 11px text with fragments run together ("No rewind   No session cards; sessions open as tabs   Approvals pop up over the window, not in the chat"). It is the only place that explains what you give up in this mode, and it reads like a footer.
- Screenshot: `chat-c15-terminal-chat-normal-dark.png`.
- Suggested fix: one short sentence plus a "What is different?" link or a three-item list with bullets. Use the Callout style so it reads as information.

### C16 - rough - Session cards truncate and hard-wrap in a narrow chat pane
- Screen: session card after Take over.
- What is wrong: "The agent waits on this sessio..." is cut. The live terminal preview wraps in the middle of a word ("echo hello from the ag / ent"). The card is fine at full width (see the OK screenshot).
- Screenshots: `chat-c16-session-card-narrow-small-light.png`, `chat-ok-session-card-agent-normal-dark.png`.
- Suggested fix: move the helper sentence under the buttons at narrow widths, and let the preview scale down instead of wrapping.

### C17 - rough - Four signals say the same thing when a question waits
- Screen: chat with a pending approval.
- What is wrong: the header pill "Needs you", the "Needs you 1" tab in the list, the amber row "Needs you" in the list, and the "Waiting for your OK" bar above the box, all while the card itself is already on screen. The bar is only useful when the card is scrolled out of view.
- Screenshot: `chat-c17-needs-you-signals-normal-dark.png`.
- Suggested fix: show the bar only when the card is not visible (an IntersectionObserver on the card). Keep the other three.

### C18 - rough - The last ticked vault looks disabled and does not say why
- Screen: Can reach picker.
- What is wrong: with one vault left ticked its checkbox is greyed out and cannot be cleared. Nothing says "a chat must reach at least one vault".
- Screenshot: `chat-c18-reach-picker-normal-dark.png`.
- Suggested fix: a one-line hint under the list when only one is left ("A chat needs at least one vault.").

### C19 - polish - Start view: "Can reach" shows twice and the empty state has no guidance
- Screen: empty start view.
- What is wrong: the header chip says "Can reach: All open vaults" and the picker under the title says "Can reach" again. The title "Chat with Claude" is small (body size) and nothing suggests what to ask or what "Ask for changes" means before the first message.
- Screenshots: `chat-c19-start-view-normal-dark.png`, `chat-c19-start-view-small-light.png`.
- Suggested fix: hide the header chip until a chat starts, enlarge the title one step, and add two or three example prompts that fit Conduit ("List my SSH hosts", "Open web-01 and check the disk").

### C20 - polish - Search shows matches but not why they matched
- Screen: chat list search.
- What is wrong: results keep the date groups and show the same truncated first message, so a chat that matched a word deep inside it looks the same as one that matched its title. Nothing is highlighted.
- Screenshot: `chat-c20-search-hit-normal-dark.png`.
- Suggested fix: show a one-line snippet with the word in bold under the title while a search is active.

### C21 - polish - Dialog details are slightly off
- Screen: New scheduled chat dialog.
- What is wrong: the close X sits level with the description line, not the title. The Can reach box is 288px wide while every other field is full width.
- Screenshot: `chat-c21-dialog-alignment-normal-light.png`.
- Suggested fix: align the close button to the title row and let the picker fill the width, as the form fields do.

### C22 - polish - A paused chat says the same thing three times
- Screen: chat paused by a vault lock.
- What is wrong: header pill "Paused", a centred note ("Work was locked, so this chat paused."), and the banner ("Paused because Work is locked"). The banner is the one with the action.
- Screenshot: `chat-c22-paused-lock-normal-dark.png`.
- Suggested fix: drop the centred note when the banner is showing. The paused-after-restart screen (`chat-ok-paused-restart-normal-dark.png`) is the good model: one banner, what was waiting, one button.

### C23 - polish - New chat opens on the provider you used last, with no hint
- Screen: New chat after a Codex chat.
- What is wrong: it opens on Codex. Only the segmented control and a small pill show it. The approval mode "used last" gets a note when it is Full auto; the provider gets nothing. Easy to start a Codex chat by accident.
- Screenshot: `chat-c23-sticky-provider-normal-dark.png`.
- Suggested fix: either follow the Default engine setting (see C5) or say "Starting with Codex, like your last chat" under the title.

### C24 - polish - An em dash in engine picker text
- Screen: Engine picker (`src/components/ai/EnginePicker.tsx`, line 63).
- What is wrong: "Pick which one to use — you can change this any time in Settings > AI > Agent." The house rule is no em dashes in UI text. The path it names is also out of date (the tab is called AI).
- Suggested fix: "Pick which one to use. You can change this any time in Settings, AI." Not captured in a screenshot (the picker does not show in the Chat tab).

## What already works well

- The paused-after-restart banner and the rewind confirm step (`chat-ok-paused-restart-normal-dark.png`, `chat-ok-rewind-confirm-normal-dark.png`) say what happens, what stays done, and give one clear button. Use them as the model for C6 and C22.
- Approval cards name the vault, the mode that asked, and keep always-ask answers to two buttons.
- Needs you counts, filters and empty state ("Nothing is waiting for you.") are clear.
- Colour and contrast hold in both themes.
- No em dashes in the chat components, except the one in C24.

## Not checked, and why

- Real tool names and asset names on approval cards. The recordings call tools on made-up ids, so cards read "Read?" and "Delete the credential?" with no asset shown. Check this against a real chat before judging the card titles.
- The toast on Archive exists ("Chat archived" with Undo) but the overlay capture is washed out, so its look was not judged.
- Locking a vault from the small window (the Vaults panel is a separate tab at 1024px); the paused-by-lock screen was only captured at the normal size.
- Windows and Linux; touch.

## How to run it again

```
node scripts/verify/ux-review/chat-review.mjs --size normal,small --mode dark,light [--only start,modes,list,...]
```

Section ids: start, modes, list, rewind, sessions, reach, paused, paused-lock, scheduled, settings, errors, terminal. Screenshots and index files go to `.verify/ux-review-chat/` (not committed).

## Fixed

Branch `build/ux-fix-chat`. Fixed: C1 to C23 (C16 in part, C5 in part). C24 belongs to the vaults fix branch. The after-screenshots were taken by the same driver on the provider stand-ins (dark, 1440x900 and 1024x700; light where noted). Every broken and confusing finding has one.

| Id | What changed | After |
|---|---|---|
| C1 | The header is a container-query layout: one row from about 800px of pane, else the title, status, Continue in and New chat stay on the first row and model, mode and reach wrap to a second (and third) row. The live scenario `chats/header-fits-narrow-pane` narrows the pane to 340, 440, 600, 760 and 1000px and measures every header control against the pane edge; it fails on the old header | `chat-fixed-c01-header-wraps-split-small-dark.png`, `chat-fixed-c01-header-split-normal-dark.png` |
| C2 | The empty chat asks `provider_status` (Settings' own check, `--version` only) and shows a warning Callout under the Claude and Codex switch for a missing or too old program, with Install steps and Check again. Send is off with the reason as its tooltip, and the terminal chat link is hidden. Backticks show as code | `chat-fixed-c02-claude-missing-normal-dark.png`, `chat-fixed-c02-claude-too-old-normal-light.png` |
| C3 | Required fields carry an asterisk, errors show under their field, clear as it is fixed, and the first problem takes focus. The Callout is for server errors only | `chat-fixed-c03-schedule-validation-small-light.png` |
| C4 | One name (Allow once) and one emphasis rule in the chat card, Needs you, the in-window notice, the desktop notification and the external agent dialog: a normal question leads with Allow once, an always-ask one leads with Deny. The asset answer is "This asset" in both card and dialog | `chat-fixed-c04-allow-once-card-normal-dark.png`, `chat-fixed-c04-needs-you-normal-dark.png` |
| C5 | Providers on this computer lead the tab. The Default Engine line now says what it drives. The external agents text is two plain sentences. Not done: the review says there is no AI panel; there is one (`Toggle AI Panel`, `ChatPanel` reads `default_engine`), so the setting is not renamed "Default for new chats", which would be false. A new chat follows the last chat's provider (C23) | `chat-fixed-c05-settings-ai-top-normal-dark.png` |
| C6 | A failed turn or a stopped chat says one plain line ("Claude could not finish this reply.", "Claude stopped working on this chat.") and keeps the provider's text behind Details. A turn that failed no longer adds a second "stopped" line. The next step is the Continue button and the box text | `chat-fixed-c06-ended-error-normal-dark.png` |
| C7 | Part right, part not: with the real Conduit settings a signed-out Codex already ends the turn with the sign-in message (the old screenshot replayed a recording whose client sent no reviewer setting). The settings refusal now asks Codex's account first and says "Codex is not signed in..." when there is no login, and otherwise says in plain words that Codex did not accept the settings, with the raw problems behind Details | `chat-fixed-c07-codex-signed-out-normal-dark.png` |
| C8 | A scheduled row shows the timing and the next run on their own lines; an empty group says what a scheduled chat is | `chat-fixed-c08-scheduled-row-small-dark.png`, `chat-fixed-c08-scheduled-empty-normal-dark.png` |
| C9 | `max-w-[80%]` moved from the bubble to its row | none (a layout fix) |
| C10 | The sign-in text shows only from 1024px of pane and is in the provider pill's tooltip otherwise; the controls wrap instead of shrinking to fragments | see C1 |
| C11 | The header shows the chat's name (the user's name, else its first message); click it to rename. Needs you leads each item with the question and shows the chat's name under it | `chat-fixed-c04-allow-once-card-normal-dark.png` |
| C12 | The More menu lists Pin, Archive, Rename and Delete | none |
| C13 | A failed or refused tool call shows its first line in danger colour on the row | none |
| C14 | The disabled Rewind icon stays hidden until the row is hovered | none |
| C15 | The terminal chat note is a Callout with one sentence and a "What is different?" list | none |
| C16 | Done in part: the helper text and the closing note wrap in a narrow card. Not done: the wrapped terminal preview ("ag / ent") is the real terminal, which is as narrow as the pane it opened in, so scaling the preview cannot fix it | `chat-fixed-c01-header-wraps-split-small-dark.png` |
| C17 | The Waiting for your OK bar shows only while a waiting card is out of view | `chat-fixed-c04-allow-once-card-normal-dark.png` |
| C18 | "A chat needs at least one vault." under the picker when one is left | none |
| C19 | The empty chat no longer repeats "Can reach" (the header holds it); the title is a size larger; three example prompts fill the box | `chat-fixed-c02-claude-missing-normal-dark.png` |
| C20 | Search shows the words around a match with the query in bold, when the title does not hold it | none |
| C21 | The close button sits on the title line when the header has a description; the vault picker fills the width | `chat-fixed-c03-schedule-validation-small-light.png` |
| C22 | While the paused banner shows, the transcript note is held back | none |
| C23 | "Starting with Codex, like your last chat." under the title when the provider came from the last chat | none |

Checks: `npx tsc --noEmit` (root and electron), `npm run lint`, `npx vitest run src`, the electron tests for chats, Codex and tray, and the live `chats`, `scheduled`, `approvals` and `external-agents` suites, plus `trust --only chats-run-with-window-closed`, all passing.
