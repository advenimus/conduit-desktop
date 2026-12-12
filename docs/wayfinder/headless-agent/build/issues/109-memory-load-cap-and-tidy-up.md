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
- [x] Mutation run (StrykerJS, security config) on `memory-tidy.ts`, the who-may-save and no-secrets checks of a tidy, reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.

**Mutation run (2026-12-12):** `memory-tidy.ts`, now in `stryker/scope.mjs`: 98.92 percent (92 killed of 93). The first run scored 89.25; tests since kill the survivors that mattered: the codes and texts of every refusal, the merged text trimmed, every merge checked for secrets before the first is written, and a `!!value!!` in a merged text reaching the note only as its ref. The one survivor is harmless: `edit` takes the change of `editMemory` only when its action is `edited`, and `editMemory` returns an edited change or none, never a saved one.
