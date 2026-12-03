# 025: New shell layout

**What to build:** Owner decision D3 (2026-12-03): the vault panel is named "Vaults". A long vault name wraps to a second line and is cut short only after two lines, with the full name shown on hover. The vault panel can be dragged wider. The new chat-first shell: chats on the left (empty for now), the middle pane, vaults on the right. On a narrow window the left and right fold into one rail you switch. Glossary terms are used on screen.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: three panes render; below the narrow width the side panes fold into one rail with a switch; on-screen terms match the glossary.
- [ ] The look and brand stay Conduit's; only the layout is new.
- [ ] The chat pane is a placeholder until the chat tickets fill it.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
