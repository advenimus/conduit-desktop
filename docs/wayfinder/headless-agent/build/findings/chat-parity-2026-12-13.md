# Chat parity: desktop vs phone (read-only audit)

Desktop = `src/components/chat/`, `chat-list/`. Phone = `ConduitiOS/Features/Chats/` (F/) and `Packages/ConduitSync/Sources/ConduitChats/` (P/), branch advenimus/headless-remote.
Known, not analysed: desktop shows no thinking inline; phone answered question card stays docked.

| Area | Desktop | Phone | Difference | Suggested match |
|---|---|---|---|---|
| Agent text | Full markdown (GFM, code blocks, lists, headings) via TextBlock | Inline-only markdown (`.inlineOnlyPreservingWhitespace`); no code blocks, lists, headings | Code and lists look broken on phone | Phone: render block markdown with a code block style |
| User message | Grey bubble right, hover Rewind icon, optional "context" line above | Accent-blue bubble right, long-press Rewind/Copy, rewind tip; no context line | Colour, rewind gesture, no Copy on desktop | Phone: neutral bubble; desktop: add Copy. Gesture differs by platform, fine |
| Tool row | Chevron, tool icon, bare tool name (mono), red failure line, "Did not finish", status icon | Status icon, summary (command/path) over tool name, "Did not run" for denied | Phone leads with what it did; desktop shows only the name | Desktop: show the summary line (agent `tool-label` is on this) |
| Tool result | Expands to output (max 48 high, scroll) or input JSON | Expands to output (40 lines) or pictures; no input fallback | Minor | Phone: show input when no output |
| Screenshots | Inline images + one-time 30-day note | Saved pictures view, "shown at the host" when not fetched | Phone has no 30-day note | Phone: add the note |
| Session cards | Card after the call that opened a session | Same (SessionCardView) | Same | none |
| Thinking | Shows only while last block | Always a "Thinking" row | Known | skip |
| Memory events | Memories line, saved/changed/forgotten/tidied notes with Undo/Keep, offer card | Skipped (REMOTE_LINK.md says so) | Phone shows none of it | Phone: add memory notes (read only first), then Undo/Keep |
| Notes/errors | Centered note, red error, "Details" expander (ErrorDetails), code in backticks styled | Label with icon, red or grey, plain text, no details | No error detail on phone | Phone: add a details disclosure |
| Rewind marker | "Rewound at 3:04. N messages hidden." with Show hidden part and Switch back | "N messages hidden by a rewind" only | No view or switch back on phone (link refuses it) | Phone: show time and the "stays done" line; switch back needs a link request |
| Question card | In the transcript, below messages, with waiting bar "Waiting for your OK" when off screen; rows Action/Asset/Vault/Why | Docked strip above composer (max 360), headline + one context line, no Why row | Placement and detail differ | Phone: add Why and Vault rows; keep dock but with the same words. Desktop placement stays |
| Buttons | Allow once, This asset, Deny (inline note box, "Deny with this note"); always-ask: same order, Deny is primary, "Always asks, in every approval mode." | Same labels; always-ask puts Deny first, Face ID on Allow once, deny note in an alert | Order and note UI differ; no "Always" on either | Phone: use the desktop order and an inline note field |
| Answered state | Card disappears | Result line ("Allowed once from this phone") stays, up to 3 | Known | skip |
| Long action | ActionText block | Scrolling mono block, "Scroll to read all" | Likely same; not compared line by line | check ActionText |
| Streaming/working | "Claude is working" spinner row; text whole at each tool call | "Working" spinner row | Wording | Phone: "{Claude} is working" |
| Stop | No Stop button (host has `interrupt` unused) | None | Same gap | decide for both together |
| Rewind/retry/edit | Rewind dialog refills composer; no retry or edit | Rewind sheet refills composer; no retry or edit | Same | none |
| Header | Title (tap to rename), status chip (Ready/Running/Needs you/Paused/Ended), memory-off tag, Continue in other provider, New chat | Nav title, chips for model, mode, reach (read only); no status chip, no rename, no memory tag, no continue-in | Big | Phone: add status chip and memory-off tag; rename and continue-in need link requests |
| Composer | Pickers inside box: model+effort, mode, reach, memory (new chat); Send | Text field and Send only | Pickers (see below) | see Pickers |
| Composer states | Disabled when ended with "Continue the chat to send"; Continue button; paused banner with Unlock/Trust/Continue | Always enabled; paused only a note; no Continue | Phone cannot show why paused or unlock | Phone: paused banner (read only, "unlock at the computer") |
| Draft | Kept per chat | One draft per screen | Minor | skip |
| Scheduled | Pane with timing, next run, last result, run history (5, Show all), edit/delete | Section per schedule, Pause/Resume/Run now, runs as rows; no edit (by design) | Last result and "Show all" missing on phone | Phone: show last result |
| Chat list | Search, New chat, All/Needs you tabs, Scheduled and Archived foot toggles, row hover Pin/Archive/Rename/Delete, activity text (spinner/Needs you/Paused/time), snippets, "From {schedule}", "Ran late", clock icon | Segmented All/Needs you/Scheduled, groups same names, icon marks, subtitle "Claude · 3:04 · Ran late" | Phone has no search, pin, archive, rename, delete; "Needs you" count in tab on both; no unread on either | Phone: search first, then swipe pin/archive |
| Grouping | Working now, Pinned, Today, Yesterday, Earlier, Archived | Same, same order and sort | Same | none |
| Timestamps | List only (time, Yesterday, date) | Same function | Same; no per-message times either side | none |
| Offline/errors | n/a (local) | Host away screen, needs-unlock banner, plan screen, "Could not read this chat" | Phone only (by nature) | none |
| Empty states | "Chat with Claude" start view, provider switch, 3 examples, terminal option; "No chats yet" | Modal New chat form; "No chats on this host yet. Start one with New chat." | Phone has no examples, no in-place start | Phone: add examples to New chat |
| Terminal chats | Listed and opened | Not shown | Phone omits | skip |

## Composer and header pickers (short)
- Model + effort + More models: desktop new and running chat. Phone: none. New chat uses host defaults (`chat.start` takes provider, mode, reach only). Running: nothing.
- Approval mode: desktop changes it in a running chat. Phone chooses at start only (three options with explanations, "Last used" tag, Full auto warning); then a read-only chip.
- Vault reach: desktop edits in a running chat. Phone picks at start (All open vaults toggle or list); then read-only chip.
- Provider: both pick at start. Desktop can continue in the other provider; phone cannot.
- "Don't use memory": desktop new chat only plus header tag. Phone none.
- Needs link requests for: model, effort, mode, reach, memory, rename, continue-in (phone-pickers owns this).

## Top 10 for "feels the same"
1. Pickers missing on the phone (model/effort, running-chat mode and reach). Desktop `ChatModelPicker.tsx`, `ChatModeControl.tsx`, `ChatReachChips.tsx`; phone `ChatThreadScreen.swift` (composer, ChatHeaderChips), `NewChatView.swift`.
2. Memory events skipped on phone. Desktop `ChatMemoryNotes.tsx`; phone `Transcript.swift` (fold default), `docs/REMOTE_LINK.md`.
3. Markdown: phone has no code blocks or lists. Desktop `ai/blocks/TextBlock.tsx`; phone `TranscriptItemView.swift` (`markdown`).
4. Tool row labels: desktop bare name, phone summary. Desktop `ChatMessages.tsx` (ToolRow); phone `TranscriptItemView.swift` (ToolRowView).
5. Question card content and place: Why/Vault rows, button order, note UI. Desktop `ChatQuestionCard.tsx`, `ChatWaitingBar.tsx`; phone `QuestionCard.swift`, `ChatQuestionsStrip.swift`, `QuestionButtons.swift`.
6. Header: no status chip, rename, memory tag. Desktop `ChatView.tsx` (Header, Status); phone `ChatThreadScreen.swift`.
7. Paused/ended: no banner, no Continue, composer never disabled. Desktop `ChatPausedBanner.tsx`, `ChatComposer.tsx`; phone `ChatThreadScreen.swift`, `Transcript.swift` (paused note).
8. Chat list actions and search missing on phone. Desktop `ChatList.tsx`, `ChatRow.tsx`; phone `ChatListSections.swift`, `HostChatsScreen.swift`.
9. Error details and notes. Desktop `ChatMessages.tsx` (Note), `ErrorDetails.tsx`; phone `TranscriptItemView.swift` (note case).
10. Start experience: examples, in-place start vs modal form. Desktop `ChatStartView.tsx`; phone `NewChatView.swift`.
