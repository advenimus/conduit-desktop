# Desktop chat-first layout

Type: prototype
Status: resolved
Blocked by: 07, 08, 10

## Question

Prototype: prototypes/desktop-layout/index.html

What should the new chat-first desktop layout look like, keeping the Conduit brand? Make rough mockups the user can react to, covering:

- The chat list (running, waiting for approval, scheduled, past).
- A chat view with live session cards and inline approval prompts.
- The multi-vault asset sidebar, with manual SSH/RDP/VNC/web still one click away.
- Session tabs, and how a session card opens to a full tab for manual takeover.
- How rewind is offered in the chat view.

Use the patterns from Chat app patterns, the terms from Domain language, and the sidebar rules from Multi-vault model. Link the mockups as assets from this ticket.
- Inherited from Multi-vault model: the sidebar design. One collapsible section per vault with name, lock icon and trust badge; locked vaults greyed with an unlock button; one search box across all open vaults; a warning when locking a vault that chats are using (see `issues/10-multi-vault-model.md`, Answer).
- Inherited from Trusted vault lifecycle: the trust badge on vaults everywhere, and the start-unlock prompt that lists the trusted vaults (see `issues/09-trusted-vault-lifecycle.md`, Carried to other tickets).
- Inherited from Approval rules: design the approval prompt (Once / This asset in this chat / Deny with an optional note; Once or Deny only for always-ask actions), the "needs you" mark in the chat list, and the desktop notification and tray badge when no window is open (see `issues/11-approval-rules.md`, Answer).
- Inherited from Chat data and session ownership: decide how long "idle for a while" is before an agent's sessions close, design the chat list grouping, pinning and archive, and show the hidden rewind branch and the list of things that cannot be undone before a rewind (see `issues/12-chat-data-and-session-ownership.md`, Answer).
- Inherited from Scheduled chats: decide how scheduled chats and their runs appear in the chat list and tray (see `issues/15-scheduled-chats.md`, Carried to other tickets).

## Answer

Prototype: [prototypes/desktop-layout/index.html](../prototypes/desktop-layout/index.html) (12 pages). Notes: [prototypes/desktop-layout/NOTES.md](../prototypes/desktop-layout/NOTES.md). The user reviewed it and decided on 2026-12-02:

1. **Home layout 1A.** Chat list on the left, the chat in the middle, vaults and assets on the right. On a narrow window it folds into one rail.
2. **Accepted as shown.**
   - One tab strip: the chat first, then its session tabs.
   - The chat stays beside a full session tab.
   - Take over always opens the full tab.
   - A "Working now" group tops the chat list.
   - "Needs you" is a second view with the same count on the tray.
   - The tray lists only chats that are working or need the user.
   - Terminal chats sit in the same list.
   - Vault chips in the chat header can change a chat's reach mid-chat.
3. **Approvals outside the chat.** Normal approvals can be answered from the "Needs you" view and from notifications. Always-ask actions open the chat first.
4. **Idle time.** Sessions an agent opened close after 30 minutes idle once the agent is done. This sets the "idle for a while" time left open in ticket 12.
5. **Rewind.** The rewind step has an optional, unticked box "also close sessions opened after this point". The hidden part of a rewound chat shows as a marker the user can reopen, and every hidden part is kept.
6. **Start a chat about this asset.** Offered on manual sessions and assets.
7. **Trust this vault.** Offered from the vault list and from a chat paused because its vault is locked.

### Left for build-time design

- The vault panel is called "Vaults" in the mockups because credentials and documents are entries, not assets (see docs/GLOSSARY.md). The final name is open.
- "This asset in this chat" is a long button that crowds the row. It may need a short label with the full text as a tooltip, or a second line.
- A new chat starts in the last used approval mode, so New chat can open on Full auto with only a small "Last used" tag. On screen this is easy to miss.
- A chat set to reach all open vaults gains each vault the user opens later. The header and New chat screen must say so, and the wording is long.
- After a rewind, a session opened in the hidden part stays live but its card is gone from the chat. Only the "Open sessions" list and the tab strip show it.
- The accepted risk that window close and screen lock keep trusted vaults open has no visible sign except "3 vaults open" in the tray. Whether the window should show it too is open.
- What the phone sees of a terminal chat is not decided. The mockup claims nothing either way.
- An approval answered from a notification can go stale if the phone answered first. The notification must update or vanish.
- Small visual flaw: "Birchwood Clinic" is cut short in the 1A vaults panel.
