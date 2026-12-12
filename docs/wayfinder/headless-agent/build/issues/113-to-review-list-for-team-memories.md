# 113: To review list for team memories

**What to build:** New agent-saved team memories wait for a person (decision 13, spec M4.5). A team memory an agent wrote or changed and no person kept since is waiting for review, by the knowledge base's unseen agent edit rule. A new one is loaded into no chat; for a changed one, chats load its last kept text until a person keeps the change. The saving editor's note says "Waiting for review" and offers Keep and Undo. Settings, Memory gets a To review list, shown to the vault's editors and admins, with Keep and Delete (for a change: Keep and Undo, which restores the last kept text). Keep marks it reviewed for the whole team. Memories a person adds or edits do not wait. Viewers see no To review list.

**Blocked by:** 110 (Settings, Memory page), 112 (Team memories and the admin switch)

**Status:** built on its own branch (`build/mem-113`), tests green; waiting to merge

**Phase:** Memory

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit (memory module, fake vaults): a new agent-saved team memory is not loaded until kept; an agent's change of a kept team memory loads the kept text until kept; Keep makes it load for every member; Delete and Undo work as the knowledge base's; a person's own save does not wait; personal memories never wait.
- [x] UI component tests: the "Waiting for review" note with Keep and Undo; the To review list with Keep and Delete for editors and admins; no list for a viewer.
- [x] Live suite `memory`: an editor's agent saves a team memory; a second member's chat does not load it; the second member keeps it from To review; their next chat loads it.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
