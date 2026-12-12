# 115: New memories on Home

**What to build:** The Home page "Agent learnings" card also lists recently saved memories (decision 21, spec M4.5). It shows the newest memory changes by agents in open vaults beside knowledge base edits, each with its text, vault, which agent and when, and Undo, which works as Undo on the chat note. A team memory waiting for review is marked so.

**Blocked by:** 106 (Save and load a memory in one vault)

**Status:** built on its own branch (`build/mem-115`)

**Phase:** Memory

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: the card's list mixes memory changes and knowledge edits newest first, from open vaults only; memories people saved are not listed.
- [x] UI component tests: a memory row shows its text, vault, agent, time and Undo; Undo removes it from the card and the vault.
- [x] Live suite `memory` (scenario `home-card`): a memory an agent saved shows on Home; Undo from Home removes it and the next chat does not load it.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
