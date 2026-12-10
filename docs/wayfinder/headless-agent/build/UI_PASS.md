# UI calls for the owner's pass

Private plan. Per D25, the build makes its best guess on UI and design calls; the owner reviews them in one pass at the end. Newest last.

| Date | Where | The call made | Why | Change it in |
|---|---|---|---|---|
| 2026-12-09 | iOS vault menu | Switch Vault and Lock (or Close) Vault lead the menu, then a divider, then the rest; no submenu | Keeps both on the first page on iPhone SE however many sync rows follow | iOS `VaultMenu` (see commit d445dd7) |
| 2026-12-09 | iOS folder delete | Every vault uses the desktop dialog: title "Delete Folder", button "Delete", "This folder contains N item(s). Are you sure you want to delete "X" and all its contents?" | Same result and words on every device | iOS `EntryListSheets`; desktop `EntryTree.tsx` |
| 2026-12-09 | iOS and host wording | Lock and approval text names the device's biometry (Face ID or Touch ID); the host's refusal says "Confirm it is you on your phone to allow this." | The iPad has Touch ID, and the host cannot know which the phone has | iOS `DeviceBiometry`; desktop `remote-approvals.ts` |
| 2026-12-09 | Chat tool rows (desktop and iOS) | Tool rows show the bare tool name (`entry_info`, not `mcp__conduit__entry_info`) | Matches the approval card; the prefix means nothing to a user | desktop `src/lib/toolName.ts`; iOS `ToolName.bare` |
| 2026-12-09 | Paired hosts list (iOS) | Two hosts with the same computer name look the same; left as is | Real Macs usually differ; worth a second line (last seen, or an id) if it bothers | iOS Paired hosts screen |

Screenshots: `findings/100-ipad-screenshots/` (approved 2026-12-09), the vault menu in `/Users/chris/Pictures/conduit-vault-menu/`.
