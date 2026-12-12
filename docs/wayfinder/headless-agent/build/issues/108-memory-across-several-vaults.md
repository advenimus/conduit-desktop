# 108: Memory across several vaults

**What to build:** With several vaults open, every memory lands in exactly one vault and every chat loads only what it may (decisions 7 to 10, spec M4.2 and M4.3). `memory_save` with "about this vault" goes to the named vault; when the chat reaches more than one vault and the agent names none, the save is refused with the reachable vaults listed, so the agent asks the user once. "About you" memories go to the memory home: always a personal vault, kept per computer, starting as the startup vault when that is personal, else the first personal vault in the startup list, else the user's only personal vault (the picker comes in 110). A chat loads the kept memories of every open vault in its reach, plus the home's "about you" memories, even when the home is outside its chosen vaults; it never reads another vault. Locked vaults in reach, and a locked home, are skipped with "Memories from N locked vaults aren't loaded". A save to a locked vault, or to a vault outside the chat's reach, is refused with the vault named. Until 112 reads a team's switch, a save meant for a team vault goes to the memory home and the result tells the agent the team did not get it. The memory block groups memories by vault and states the conflict rule: the memory from the vault the work belongs to wins for that work, style preferences apply everywhere else, and if still unclear the agent asks once and saves the answer.

**Blocked by:** 106 (Save and load a memory in one vault)

**Status:** built on its own branch (`build/mem-108`), tests green; waiting to merge

**Phase:** Memory

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit (memory module, fake vaults): each landing case of spec M4.2; the refusal lists the reachable vaults; the memory home default in each startup vault setting (personal vault, team vault, hub, a list, no personal vault); a team vault is never the home.
- [x] Unit: what a chat loads for "all open vaults", for chosen vaults with the home among them, and for chosen vaults without the home (only "about you" from the home); a locked vault in reach and a locked home are counted for the line; a vault outside the reach is never read (the fake vault records every read).
- [x] Unit: saves outside the reach and to a locked vault are refused with the vault named; a team vault save goes home with the "team did not get it" result.
- [x] Integration (provider stand-ins): the block groups memories by vault with quoted names, states the conflict rule, and ends with the locked vaults line when there is one.
- [x] Live suite `memory`: with two personal vaults, a memory about vault A is not loaded in a chat limited to vault B; an "about you" memory loads in both; locking vault A makes a new chat show the locked vaults line and still start.
- [x] Mutation run (StrykerJS, security config) on the who-may-save checks touched here (reach and memory home) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.

**Mutation run (2026-12-12):** `memory-reach.ts`, `app-memory.ts` and `default-home.ts`, now in `stryker/scope.mjs`: 97.4 percent (188 killed of 193). The five survivors are equivalent mutants: `chooseVault` with use `''` instead of `'one'` takes the same branches; an empty or placeholder vault name matches no vault, since vault ids and names are never empty (three mutants); and a placeholder startup list item has no `kind`, so it is never taken for a personal vault.

