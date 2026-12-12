# 112: Team memories and the admin switch

**What to build:** Team memories and the "Agents can save team memories" switch (decisions 11, 12 and 13, spec M4.6). The server gains a nullable boolean on teams, where null and true both mean on, so every team starts on. A new server function changes it for team admins only; a direct row update is refused, as for agent trust; each change writes one team audit row (two new audit actions, allowed and blocked). The desktop reads it in the same query and at the same times as agent trust: when a team vault opens, when Settings, Team opens, and every 5 minutes while a team vault is open. Settings, Team shows the switch next to "Agent trust"; admins change it, members see it read only. An agent's save to a team vault goes there only when the user is an editor or admin of that vault and the switch is read and on; otherwise it goes to the memory home and the agent says the team did not get it. Team memories show who saved them and when ("Saved by Chris's agent, Dec 12"), and load into the chats of every member whose chat reaches the vault. An agent's save in a team vault goes to the team audit log as an agent change, named "Memory", never with the memory's text.

**Blocked by:** 108 (Memory across several vaults)

**Status:** built on its own branch (`build/mem-112`), tests green; waiting to merge

**Phase:** Memory

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Server: only a team admin changes the switch; a direct row update is refused; each change writes exactly one audit row; a team made before the column reads as on.
- [x] Unit (desktop reader): the switch is read with agent trust at the same times; until it is read, agent saves to that team's vaults go home.
- [x] Unit (memory module, fake vaults): an editor's and an admin's agent save to the team vault; a viewer's agent saves home with the "team did not get it" result; with the switch off every agent save goes home; people still add and edit team memories with the switch off; team memories load for a member whose chat reaches the vault.
- [x] Unit: a team memory carries the person's name and shows "Saved by <name>'s agent, <date>"; the team audit row for an agent's save names "Memory" and holds no memory text.
- [x] UI component tests: the switch in Settings, Team for an admin and read only for a member; the failure message when a change is refused.
- [x] Live suite `memory`: an editor's agent saves a team memory and a second member's new chat loads it; the admin turns the switch off and the next agent save goes to the saver's memory home with the message; a viewer's agent save goes home.
- [x] Mutation run (StrykerJS, security config) on the team role and switch checks reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Features list entry written.
- [ ] Merged to the private integration branch, tests green, type check and build pass.

**Built (2026-12-12):** the server rule and switch in `appwrite/src/api/rpc/team-switch.ts` and `team-agent-memory.ts`; the reader in `electron/ipc/team-trust.ts` and `team-trust-policy.ts` (switch and the account's vault roles, read with agent trust); the save and forget rules in `electron/services/memory/memory-reach.ts`; the team audit row in `memory-audit.ts`, written from `electron/ipc-server/handlers/memory.ts`; the switch in `src/components/settings/TeamAgentMemorySetting.tsx`; live scenario `memory/team-memories`. The server cannot tell an agent's write from a person's (the memory's data is sealed), so the switch is the desktop's rule; the server's own rule, editors and admins only, is the backstop for the role. Mutation (security config, `memory-reach.ts`, `memory-audit.ts`, `app-memory.ts`, `team-trust-policy.ts`, `team-trust.ts`): see the build report.
