# 106: Save and load a memory in one vault

**What to build:** The tracer for memory (spec Part 3). With one personal vault open, the user tells a Claude chat "remember that I like short answers". The agent saves it with `memory_save` on its own, and the chat shows a "Memory saved" note with the text, the vault and Undo. The next Claude chat gets the memory when it starts: a memory block sits at the top of its first message, before any asset, carry-over or scheduled context, and the user sees "1 memory loaded" above their message. "Forget that" removes it with `memory_forget`, with the same kind of note. `memory_list` lists what the chat may load. Undo on any note reverses it, also after a restart. A memory is a hidden document in its vault (spec M4.1): its name is always "Memory" and its notes are empty; its text and every revision are sealed with the vault's key by the existing vault crypto (the personal vault's key, or the team vault's encryption key) and kept in their own config keys; an empty `embedded` marker keeps it out of every list in apps that predate memory. It syncs like any entry, and two versions of one memory resolve by themselves without sealing again. Only the main process opens memory text; the window never gets a sealed value or a key. No secrets (spec M4.4): a `!!value!!` span becomes a vault secret and the memory keeps only its ref; a saved password in plain text is refused; a ref to an entry in another vault is refused; plaintext spans reach the agent as `[SECRET_n]`. The tools are class Look, work only in Conduit chats, and their descriptions and the server instructions carry what to save (decision 19), the no-secrets rule, and that a fact about one machine goes to that machine's knowledge base; the server line that calls the knowledge base "your memory" is rewritten. In this ticket every memory lands in the one open personal vault; several vaults and the memory home come in 108. A chat always starts, even when its memories cannot be read.

**Blocked by:** None (can start immediately)

**Status:** built on its own branch (`build/mem-106`), tests green; waiting to merge

**Phase:** Memory

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit (memory module, fake vault): a save writes the memory record of spec M4.1; a forget deletes it; list returns it; what a chat loads holds it; a forgotten memory is not loaded; a text longer than 300 characters or on more than one line is refused.
- [x] Unit: Undo of a new memory deletes it; Undo of an edit restores the previous text as a new user revision; Undo of a forget makes the memory again; Undo after someone changed the memory since refuses and says so; Undo works from a note read back after a restart.
- [x] Contract vectors: a memory entry is hidden by the shipped hide rule (`kb` or `embedded`) and by the new `memory` rule; it is never read as a knowledge article or an embedded secret; its revisions follow knowledge base contract section 5; two versions of one memory resolve to the same value on any device, copying sealed values without sealing again.
- [x] Unit, sealing: the memory text never appears in plain text in the personal vault file or in a team row as the server holds it, proven by tests that read the raw file and the raw row, after a save, an edit, a merge and a master password change; an unchanged text is never sealed again; a memory still opens after a master password change; the entry data sent to the window holds no sealed value; document and entry tools refuse a memory's id.
- [x] Unit, no secrets: a `!!value!!` span becomes a vault secret nested under the memory, with a ref in the text; a text holding a saved secret of an open vault in plain text is refused with a pointer to `secret_create`; a ref to an entry outside the memory's vault is refused; plaintext spans reach the agent as `[SECRET_n]`; the orphan rule reads the memory's history; deleting a memory deletes its secrets.
- [x] MCP: `memory_save`, `memory_forget` and `memory_list` are in the one tool class map as Look; their descriptions carry the save rules; a call that does not come from a Conduit chat gets "Memory works in Conduit chats only."
- [x] Integration (provider stand-ins, Claude): the first message as the provider gets it starts with the memory block, then any other context, then the user's words; memory text and vault names are quoted as data; a resumed chat does not send the block again; a rewind to before the first message loads memories again.
- [x] UI component tests: the "Memory saved" and "Memory forgotten" notes show the text, the vault and Undo; the "1 memory loaded" line shows above the first message.
- [x] Live suite `memory` (new, on the existing harness with provider stand-ins): a save shows its note; a new chat loads the memory; Undo removes it and the next chat does not load it; forget works the same way; the memory reaches a second device through sync and stays out of that device's lists.
- [x] A chat whose memories cannot be read starts with none and a line saying so.
- [x] Mutation run (StrykerJS, security config) on the sealing of memory text and the no-secrets check reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Features list entry written.
- [ ] Merged to the private integration branch, tests green, type check and build pass.

**Built (2026-12-12):** the memory module (`electron/services/memory/`) with sealing in `memory-seal.ts` and the no-secrets check in `memory-secrets.ts`; tools in `mcp/src/tools/memory.ts`, answered by `electron/ipc-server/handlers/memory.ts`; the block at the first message in `ChatHost`; notes and Undo in `src/components/chat/ChatMemoryNotes.tsx` and `electron/ipc/memory-notes.ts`; conflict settling in `electron/services/sync/memory-auto-resolve.ts`; contract vectors in `electron/services/memory/__vectors__/`. Choices made while building:

- A master password change on a synced vault goes through the sync engine, which re-encrypts only secret registers. Memories are opened with the old key before it and sealed with the new key after it, as ordinary edits (`memory-key-change.ts`); the non-synced path and team key rotation re-seal inside `ConduitVault.rekey`. A memory edited on another device under the old key, or kept in an old restore snapshot, stays unreadable after that device moves to the new key; a chat counts it unreadable and still starts.
- The stand-in integration test covers the block's order and quoting and a continued chat; a rewind to before the first message is tested on `ChatHost` with a fake provider, since the rewind recordings fork after the first turn.
- `replaces` takes one id (an edit). Merging several comes with `memory_tidy` (109).
- Undo of a forget cannot bring back secrets the forget deleted with the memory; it refuses with a message.
- Until the memory home exists (108), "about you" memories go to the first open personal vault, even outside the chat's reach.
- Export and import do not open and re-seal memory text yet; moving memories between vaults comes with 110.
- The mutation run covers `memory-seal.ts`, `memory-secrets.ts` and `memory-key-change.ts`: 98.9 percent; the one survivor (an empty `catch` in the ref check returns `undefined`, as falsy as `false`) is harmless.

