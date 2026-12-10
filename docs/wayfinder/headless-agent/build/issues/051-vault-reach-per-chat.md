# 051: Vault reach per chat

**What to build:** Decision D8: the chip in the chat header and the New chat choice read "All open vaults", with the tooltip (and, on New chat, the note beside it) "Includes vaults you open later"; a chosen set shows as the vault names, one chip each (decided by default on 2026-12-03 while the owner was away; the owner may revisit). By default a chat can reach every open vault, including vaults opened later. The user can limit reach when starting the chat or later from the vault chips in its header, and the header shows reach.

**Blocked by:** 026 (Vault panel), 036 (Tracer: a Claude chat streams a reply)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: default reach includes a vault opened later; a limited chat cannot touch a vault outside its reach; changing chips changes reach at once.
- [x] The header shows which vaults the chat can reach.
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (the vault reach check) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
