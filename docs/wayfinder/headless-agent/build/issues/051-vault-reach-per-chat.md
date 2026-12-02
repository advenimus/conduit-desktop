# 051: Vault reach per chat

**What to build:** Design decision needed from the owner first: The wording for a chat that reaches all open vaults, including vaults opened later. (Decision D8 in the build README.) By default a chat can reach every open vault, including vaults opened later. The user can limit reach when starting the chat or later from the vault chips in its header, and the header shows reach.

**Blocked by:** 026 (Vault panel), 036 (Tracer: a Claude chat streams a reply)

**Status:** needs-owner-decision

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: default reach includes a vault opened later; a limited chat cannot touch a vault outside its reach; changing chips changes reach at once.
- [ ] The header shows which vaults the chat can reach.
- [ ] Mutation run (StrykerJS, security config) on the security parts touched here (the vault reach check) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
