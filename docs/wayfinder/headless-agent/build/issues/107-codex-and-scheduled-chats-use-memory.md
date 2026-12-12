# 107: Codex and scheduled chats use memory

**What to build:** Memory works the same in a Codex chat and in every scheduled run (decision 5). A Codex chat gets the memory block at the top of its first message, as a Claude chat does, and its agent saves, forgets and lists memories with the same tools, notes and Undo. Codex asks Conduit about each memory tool call through the one tool class map, like any tool, so the calls ask only in Ask mode. A scheduled run loads memories when the run starts, from the vaults in the schedule's reach, never when the schedule was made; what a run saves shows as notes in that run's chat. A run whose vault is locked still starts, with the locked vaults line, and the user is told as for any waiting run.

**Blocked by:** 106 (Save and load a memory in one vault)

**Status:** built on its own branch (`build/mem-107`), tests green; waiting to merge

**Phase:** Memory

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Provider stand-in recordings extended with memory tool calls for Codex, stamped with the program version.
- [x] Integration (provider stand-ins, Codex): the first message carries the memory block before any other context; `memory_save` and `memory_forget` pass through Codex's approval path and ask only in Ask mode; the notes and Undo appear in the chat.
- [x] Unit (fake clock): a scheduled run loads memories at run start; a memory saved between two runs reaches the second run; a memory forgotten between runs does not; a run with a locked vault in reach starts with the locked vaults line.
- [x] Live suite `memory`: a Codex chat loads a memory a Claude chat saved, and saves one a later Claude chat loads; a scheduled run loads memories and its save shows as a note in the run's chat.
- [x] Live suite `scheduled` still passes.
- [x] Merged to the private integration branch, tests green, type check and build pass.
