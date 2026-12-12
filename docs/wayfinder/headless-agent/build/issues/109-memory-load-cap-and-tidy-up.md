# 109: Memory load cap and tidy-up

**What to build:** A chat loads at most about 4,000 characters of memory, most used first, then newest change (decision 16, spec M4.3). Memories past the cap are left out and the block says how many, adding that `memory_list` finds them. Uses are counted on this computer only, beside the saved chats, as memory ids and counts, never text: a save or repeat save, an edit, a Keep from review, or a `memory_list` lookup with a query, for the memories it returns (a list with no query is not a use, so listing never resets a stale mark). `memory_list` marks each memory as loaded or left out, and as stale after 180 days with no use and no change. The agent tidies with `memory_tidy`: it merges repeats and drops stale or wrong memories in one call, which shows one "Memories tidied" note with one Undo for the whole tidy. A merge stays inside one vault.

**Blocked by:** 108 (Memory across several vaults)

**Status:** built on its own branch (`build/mem-109`), tests green; waiting to merge

**Phase:** Memory

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit (memory module, fake vaults): the order (most used, then newest change) and the 4,000-character cap; the left-out count; a memory just saved ranks by its use and time like any other.
- [x] Unit: the uses store holds only ids and counts; each kind of use counts once per event; a memory saved on another device starts with no uses here.
- [x] Unit: `memory_tidy` merges within one vault and refuses a merge across vaults; one Undo restores every merged and dropped memory; stale marks follow the 180-day rule.
- [x] MCP: `memory_tidy` is in the one tool class map as Look; its description says when to tidy.
- [x] Integration (provider stand-ins): the block's left-out line appears only when memories were left out.
- [x] UI component tests: the "Memories tidied" note lists what was merged and dropped, with one Undo.
- [x] Live suite `memory`: a vault over the cap gives the left-out line; a tidy shrinks it; Undo brings every memory back.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
