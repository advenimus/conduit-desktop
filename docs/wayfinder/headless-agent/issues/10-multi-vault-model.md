# Multi-vault model

Type: grilling
Status: resolved
Blocked by: 08

## Question

The app becomes multi-vault: all open vaults show in one sidebar, shared by the user and agents. Today only one vault (plus one team vault) can be active. How do several open vaults behave together?

- Sidebar: how vaults are shown, ordered, collapsed, and told apart (personal versus team, trusted versus not).
- Search: across all open vaults or one at a time; how results show which vault they came from.
- Device leases: how leases in `personal_vault_sessions` work when several vaults are open, and what happens when another device takes one over.
- Limits: a maximum number of open vaults, per plan or fixed.
- Personal plus team vaults together, and several team vaults.
- Locking one vault while a chat is using it: what the chat and its sessions do.
- How an agent picks or is told which vault to use when an asset name exists in two vaults.

## Answer

Decided with the user on 2026-12-02.

1. Sidebar: one collapsible section per vault, each showing its name, lock icon and trust badge. Locked vaults stay listed, greyed out, with an unlock button. One search box searches all open vaults.
2. Limit: no limit on how many vaults can be open at once. This follows from the settled premise that personal and team vaults are open together.
3. Locking a vault that a chat is using: the app warns that chats are using it. If the user goes ahead, that vault's sessions close and those chats pause with a clear note. They can carry on once the vault is open again.
4. Agent writes name their vault: every create or change names its vault. If the agent is unsure, it asks the user. The chat shows which vault was changed.
5. Free plan rule stays: on Free, a vault can be open on one device at a time. If another device takes it, the host's chats pause with a clear note and its running sessions stay up, as today. Pro and Team have no such limit.

### Known constraints

Found by code survey on 2026-12-02. The build must deal with these.

- The lease is one row per user, vault and device, so one device can hold several vaults. The server schema does not block it. The 5-device account cap counts devices, not vaults, so a host with many vaults counts once.
- The client assumes one vault. `AppState.vault` and `getActiveVault()` have about 110 call sites in 28 files, plus about 100 direct uses.
- The sync slot allows exactly one personal vault.
- Personal and team vaults are mutually exclusive today.
- `closeAllSessions` is global.
- Sessions record no vault id, so a per-vault lock cannot find its own sessions.
- MCP tools take no vault parameter.
- The lock reason is a single global value.
- The renderer vault store holds one vault.
- Idle lock and auto-unlock assume one vault.
- Team vault sync is last-write-wins per entry with no field-level merge. Personal vaults use the field-level merge engine.
- A soft lock (another device took the vault) clears the key but leaves sessions running. A manual lock closes all sessions.
- Not verified: iOS behavior with several vaults. Not verified: the server heartbeat and release paths for a device holding several vaults.

### Carried to other tickets

Open details, not decided here.

- Chat data and session ownership: sessions must record their vault and entry.
- Approval rules and External agents under the new trust model: every MCP tool needs a vault parameter or a vault-qualified entry id.
- Desktop chat-first layout: the sidebar design.
- Phasing and migration: the single-vault refactor is likely the largest build slice and should be an early phase.
- Team vault last-write-wins with agents writing is left as is, unless phasing raises it.
