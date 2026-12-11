# See plans link on locked features (desktop)

Owner decision 2026-12-11 (fit check question 8): wherever a plan locks a feature on the desktop, one quiet "See plans" link. No pop-ups, banners, badges or repeated prompts. Nothing changes on iOS.

The link is `src/components/upgrade/SeePlansLink.tsx` (a small link-style button). It calls `openPlans()` in `src/lib/plans.ts`, which invokes the existing `auth_open_pricing` handler (`electron/ipc/auth.ts`), which opens `{websiteUrl}/pricing` in the browser. Toasts use `seePlansToastAction` from the same file.

## Spots that show the link

| Where | Gate | Before |
|---|---|---|
| Chat list, Scheduled group (`ScheduledChats.tsx`) | a due run waits on the plan | "Upgrade" button |
| Scheduled chat dialog (`ScheduledChatDialog.tsx`) | `scheduled_chats_enabled === false` | note only |
| Settings > Backup, Cloud Backup (`CloudBackupSection.tsx`) | `cloud_sync_enabled` off, and the server's plan refusal notice | note only, "Upgrade" button on the refusal |
| Settings > Paired phones (`RemotesTab.tsx`) | `pairing_enabled === false` | note only |
| Settings > Sync plan note (`SyncTab.tsx`) | a vault can be open on one device only | none |
| Settings > iPhone and iPad (`MobileTab.tsx`) | `vault_max_open_devices === 1` | none |
| Entry tree, locked entry menu (`EntryTree.tsx`) | entry locked by the connection limit | "Upgrade to Access" item |
| Entry tree, connection limit (`EntryTree.tsx`) | connection count at the limit | banner with "Upgrade to Pro" |
| Toasts for a locked entry and the entry limit (`entryStore.ts`, `EntryTree.tsx`) | same gates | text "Upgrade your plan..." |
| Password History footer (`PasswordHistoryDialog.tsx`) | Free history limit | "Upgrade for full history." |
| Take-over dialog (`TakeoverDialog.tsx`) | Free one-device rule | "Upgrade to Pro" button |
| Soft-lock dialog (`DisplacedDialog.tsx`) | `plan_limit` | "Upgrade" button |
| Team Vault In Use dialog (`ProVaultLockDialog.tsx`) | not on the Team plan | "Upgrade to Team" button and a benefits column |
| Vault switcher, Team Vaults (`VaultSwitcherMenu.tsx`) | signed in, not a team member | "Upgrade to Team for shared vaults" row |

Removed: `UpgradeBanner.tsx` (its only use was the connection limit banner) and `syncApi.openPricing` (the two sync dialogs now use the shared link).

## Left as they are, on purpose

- Account and trial billing: Settings > Account (Subscribe Now, Subscribe), the sidebar trial card (Start Free Trial), the trial toasts in `App.tsx`. These manage a subscription; they are not a locked feature.
- Home attention cards (`attention.ts`): already use the label "See plans" and the same page.
- Onboarding steps (another builder owns them).
- Plan notes and pills with no link need: the Pro and Team pill, `scheduleLabels.ts` "Runs on Pro and Team", the locked-entry icon on rows.
- Main-process messages that also reach the phone and agents (`tier-lock.ts`, `scheduled-plan-gate.ts`, `cloud-backup-notice.ts`). Their wording is shared with iOS and MCP, so it is unchanged; the desktop toast that shows one has no action.
- Side-file banner "upgradeWording": it means updating the app, not a plan.
- Switches the user turned off (no link anywhere for those).
