# 110: Settings, Memory page

**What to build:** A Settings, Memory page (decision 17, spec M4.7). It lists every memory grouped by open vault, each with its text, who saved it and when; locked vaults are listed with Unlock. The user can edit, delete or move a memory. A move goes only to a vault the user can write; the text is sealed again with the target vault's key, the memory's secrets move with it under new ids and its refs are rewritten. The page gets memory text from the main process, never a sealed value. Edits here are the user's own revisions. Team memories are read only for viewers. The page holds the memory home picker (personal vaults only), a warning on each vault whose kept memories total more than the 4,000-character load cap, and a "Use memory" switch kept per computer: off, no chat on this computer loads or saves memories, and memories are kept. The To review list joins this page in 113.

**Blocked by:** 108 (Memory across several vaults)

**Status:** built on its own branch (`build/mem-110`), tests green; waiting to merge. The "Memory off" tag for the global switch waits for 111's tag (whichever lands second wires it)

**Phase:** Memory

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit (memory module): the overview groups by vault and leaves out locked vaults' memories; edit writes a user revision; delete removes the memory and its secrets; move recreates the memory in the target vault, sealed with that vault's key, with its secrets under new ids and rewritten refs, and removes it from the source; a move to a vault the user cannot write is refused.
- [x] Unit: the over-cap warning appears exactly when a vault's kept memories total more than 4,000 characters; the home picker offers personal vaults only.
- [x] Unit: with "Use memory" off, no chat loads memories and every memory tool is refused with "Memory is off in this chat."; the setting survives a restart.
- [x] UI component tests: the page's groups, edit, delete with confirm, move, the home picker, the warning, the switch, read only team memories for a viewer.
- [ ] Every chat shows the "Memory off" tag with a tooltip naming this switch while it is off (the tag comes from 111; whichever of 110 and 111 lands second wires this).
- [x] Live suite `memory`: edit a memory in Settings and a new chat loads the new text; move it to another vault and a chat limited to the first vault no longer loads it; turn "Use memory" off and a new chat loads nothing; quit and reopen, and the switch is still off.
- [x] Features list entry written.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
