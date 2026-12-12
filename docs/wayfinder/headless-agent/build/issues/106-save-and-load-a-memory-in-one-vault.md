# 106: Save and load a memory in one vault

**What to build:** The tracer for memory (spec Part 3). With one personal vault open, the user tells a Claude chat "remember that I like short answers". The agent saves it with `memory_save` on its own, and the chat shows a "Memory saved" note with the text, the vault and Undo. The next Claude chat gets the memory when it starts: a memory block sits at the top of its first message, before any asset, carry-over or scheduled context, and the user sees "1 memory loaded" above their message. "Forget that" removes it with `memory_forget`, with the same kind of note. `memory_list` lists what the chat may load. Undo on any note reverses it, also after a restart. A memory is a hidden document in its vault (spec M4.1): its text is the document body, its name is always "Memory", its metadata and history sit in their own config keys, and an empty `embedded` marker keeps it out of every list in apps that predate memory. It syncs like any entry. No secrets (spec M4.4): a `!!value!!` span becomes a vault secret and the memory keeps only its ref; a saved password in plain text is refused; a ref to an entry in another vault is refused; plaintext spans reach the agent as `[SECRET_n]`. The tools are class Look, work only in Conduit chats, and their descriptions and the server instructions carry what to save (decision 19), the no-secrets rule, and that a fact about one machine goes to that machine's knowledge base; the server line that calls the knowledge base "your memory" is rewritten. In this ticket every memory lands in the one open personal vault; several vaults and the memory home come in 108. A chat always starts, even when its memories cannot be read.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Phase:** Memory

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit (memory module, fake vault): a save writes the memory record of spec M4.1; a forget deletes it; list returns it; what a chat loads holds it; a forgotten memory is not loaded; a text longer than 300 characters or on more than one line is refused.
- [ ] Unit: Undo of a new memory deletes it; Undo of an edit restores the previous text as a new user revision; Undo of a forget makes the memory again; Undo after someone changed the memory since refuses and says so; Undo works from a note read back after a restart.
- [ ] Contract vectors: a memory entry is hidden by the shipped hide rule (`kb` or `embedded`) and by the new `memory` rule; it is never read as a knowledge article or an embedded secret; its revisions and automatic conflict resolution follow knowledge base contract section 5 on the memory keys.
- [ ] Unit, no secrets: a `!!value!!` span becomes a vault secret nested under the memory, with a ref in the text; a text holding a saved secret of an open vault in plain text is refused with a pointer to `secret_create`; a ref to an entry outside the memory's vault is refused; plaintext spans reach the agent as `[SECRET_n]`; the orphan rule reads the memory's history; deleting a memory deletes its secrets.
- [ ] MCP: `memory_save`, `memory_forget` and `memory_list` are in the one tool class map as Look; their descriptions carry the save rules; a call that does not come from a Conduit chat gets "Memory works in Conduit chats only."
- [ ] Integration (provider stand-ins, Claude): the first message as the provider gets it starts with the memory block, then any other context, then the user's words; memory text and vault names are quoted as data; a resumed chat does not send the block again; a rewind to before the first message loads memories again.
- [ ] UI component tests: the "Memory saved" and "Memory forgotten" notes show the text, the vault and Undo; the "1 memory loaded" line shows above the first message.
- [ ] Live suite `memory` (new, on the existing harness with provider stand-ins): a save shows its note; a new chat loads the memory; Undo removes it and the next chat does not load it; forget works the same way; the memory reaches a second device through sync and stays out of that device's lists.
- [ ] A chat whose memories cannot be read starts with none and a line saying so.
- [ ] Mutation run (StrykerJS, security config) on the no-secrets check reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Features list entry written.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
