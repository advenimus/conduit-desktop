# 025: New shell layout

**What to build:** Design decision needed from the owner first: The final name of the vault panel ("Vaults" in the mockups), and how a long vault name such as "Birchwood Clinic" fits instead of being cut short. (Decision D3 in the build README.) The new chat-first shell: chats on the left (empty for now), the middle pane, vaults on the right. On a narrow window the left and right fold into one rail you switch. Glossary terms are used on screen.

**Blocked by:** None (can start immediately)

**Status:** needs-owner-decision

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: three panes render; below the narrow width the side panes fold into one rail with a switch; on-screen terms match the glossary.
- [ ] The look and brand stay Conduit's; only the layout is new.
- [ ] The chat pane is a placeholder until the chat tickets fill it.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
