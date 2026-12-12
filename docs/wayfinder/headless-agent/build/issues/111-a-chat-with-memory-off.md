# 111: A chat with memory off

**What to build:** New chat gets a "Don't use memory" choice, off by default (decision 18, spec M4.7). It is fixed for the chat and saved with it. Such a chat loads no memories and shows no "memories loaded" line; its first message carries only the line that memory is off in this chat; every memory tool is refused with "Memory is off in this chat."; its header shows a "Memory off" tag. A scheduled chat's setup has the same choice, and each run follows it. A chat started from the phone uses memory. Claude Code's and Codex's own memory stays off in every Conduit chat (decision 20): tests pin the Claude chat's empty settings sources and empty built-in tools, and Codex's `features.memories` off.

**Blocked by:** 106 (Save and load a memory in one vault)

**Status:** built on its own branch (`build/mem-111`), tests green; waiting to merge. The "Memory off" tag shows for a chat started with memory off; the tooltip for the Settings switch comes with 110, which wires the switch into the same tag (see its checklist).

**Phase:** Memory

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit (memory module): a chat with memory off loads nothing and every memory tool is refused; the choice is saved with the chat and survives a restart and a rewind.
- [ ] Unit: a scheduled chat with memory off starts runs with no memories; the choice is part of its setup.
- [ ] Unit: the Claude chat's options keep no settings sources and no built-in tools; the Codex chat settings keep `features.memories` off.
- [ ] Integration (provider stand-ins, Claude and Codex): the first message of a chat with memory off has no memory block, only the memory off line.
- [ ] UI component tests: the New chat choice, off by default; the "Memory off" tag in the header; the scheduled chat setup's choice.
- [ ] Live suite `memory`: a chat started with "Don't use memory" loads none, shows the tag, and an attempt to remember is refused; the next normal chat still loads memories.
- [ ] Mutation run (StrykerJS, security config) on the memory off check reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Features list entry written.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
