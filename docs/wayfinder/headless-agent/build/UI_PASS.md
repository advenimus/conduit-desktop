# UI calls for the owner's pass

Private plan. Per D25, the build makes its best guess on UI and design calls; the owner reviews them in one pass at the end. Newest last.

| Date | Where | The call made | Why | Change it in |
|---|---|---|---|---|
| 2026-12-09 | iOS vault menu | Switch Vault and Lock (or Close) Vault lead the menu, then a divider, then the rest; no submenu | Keeps both on the first page on iPhone SE however many sync rows follow | iOS `VaultMenu` (see commit d445dd7) |
| 2026-12-09 | iOS folder delete | Every vault uses the desktop dialog: title "Delete Folder", button "Delete", "This folder contains N item(s). Are you sure you want to delete "X" and all its contents?" | Same result and words on every device | iOS `EntryListSheets`; desktop `EntryTree.tsx` |
| 2026-12-09 | iOS and host wording | Lock and approval text names the device's biometry (Face ID or Touch ID); the host's refusal says "Confirm it is you on your phone to allow this." | The iPad has Touch ID, and the host cannot know which the phone has | iOS `DeviceBiometry`; desktop `remote-approvals.ts` |
| 2026-12-09 | Chat tool rows (desktop and iOS) | Tool rows show the bare tool name (`entry_info`, not `mcp__conduit__entry_info`) | Matches the approval card; the prefix means nothing to a user | desktop `src/lib/toolName.ts`; iOS `ToolName.bare` |
| 2026-12-09 | Paired hosts list (iOS) | Two hosts with the same computer name look the same; left as is | Real Macs usually differ; worth a second line (last seen, or an id) if it bothers | iOS Paired hosts screen |
| 2026-12-10 | Chat top bar, provider | A new chat's provider is a compact list (Claude, Codex) in the top bar, next to the model list; the empty-chat start view keeps its Claude and Codex switch and follows it. After the first message it is a fixed label with the tooltip "Start a new chat to use Codex" (or Claude) | The model and mode already use lists in the bar; the "Continue in Codex" button is the way to switch with a summary | desktop `ChatView.tsx` (`Header`) |
| 2026-12-10 | Chat top bar, model | A new Claude chat offers Default, Opus, Sonnet and Haiku before the first message; once started, Claude Code's own list replaces it. Fable and other models appear only after the chat has started | The real list exists only after Claude Code starts; the names are Claude Code's own aliases and are accepted on any plan | desktop `electron/services/chats/chat-models.ts` (`CLAUDE_MODEL_CHOICES`) |
| 2026-12-10 | Side panes, New chat and search | The New chat button, the search box and the Chats and Vaults switch sit 12px in from both sides of the pane (was 8px), in the chats pane, the vaults pane and the narrow window's rail. The 1px gap under the pane header is unchanged | 12px is the app's card and row padding and lines up with the text of the rows below | desktop `ChatList.tsx`, `VaultPanel.tsx`, `SideRail.tsx` |

Screenshots: `findings/100-ipad-screenshots/` (approved 2026-12-09), the vault menu in `/Users/chris/Pictures/conduit-vault-menu/`.
Screenshots for the 2026-12-10 chat top bar rows: `findings/chat-header-ui/`.
