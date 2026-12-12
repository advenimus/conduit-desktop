# 114: Teams user with no personal vault

**What to build:** A Teams user with no personal vault has no memory home (decision 14, spec M4.9). The first time their agent wants to save an "about you" memory in a chat, Conduit shows a card in the chat: "Keep memories about you in a small personal vault?" with Create and Not now. Create opens the new personal vault dialog named "My memories"; the new vault becomes the memory home and the save goes ahead. Not now stops the card for the rest of that chat. Until there is a home, "about you" saves are refused with a result that tells the agent to say once in that chat that it can't keep memories about the user. Saves about a team vault work as before.

**Blocked by:** 112 (Team memories and the admin switch)

**Status:** built on its own branch (`build/mem-114`), tests green; waiting to merge

**Phase:** Memory

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit (memory module): with no personal vault an "about you" save is refused with the say-once result; the card is offered once per chat; Not now ends offers in that chat; a new personal vault becomes the home and the waiting save lands in it; a viewer's or switch-off team save with no home is refused the same way.
- [x] UI component tests: the card, Create opening the new vault dialog with the name filled in, Not now.
- [x] Live suite `memory`: a Teams account with only a team vault asks to remember a preference; the card shows; Create makes the vault and the memory lands there; a new chat loads it.
- [x] Merged to the private integration branch, tests green, type check and build pass.
