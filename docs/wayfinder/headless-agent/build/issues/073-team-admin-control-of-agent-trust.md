# 073: Team admin control of agent trust

**What to build:** Decision D12: Decided by default on 2026-12-03 while the owner was away (the owner may revisit): one team-wide switch, `teams.agent_trust_allowed`, off by default. Only team admins change it, through the `set_team_agent_trust` server function (a direct row update is refused), and each change goes to the team audit log. Admins turn it on or off in Settings, Team on the desktop ("Agent trust"); members see the same switch there, read only. The desktop reads it with the team's rows when a team vault opens, before a grant, when Settings, Team opens, and every 5 minutes while a team vault is trusted or open; until it has an answer it treats every team vault as not allowed. When it reads "off", trust ends on that team's vaults on that computer. A team vault has no master password, so trusting one needs the admin's allow, the vault open, and the warning confirmed. Start unlock still lists personal vaults only: a trusted team vault has no password or Touch ID entry and opens from the vault list with one click as before, then stays open. The team audit log records agent actions as it already does (each agent change and always-ask reveal in a team vault, with the agent's name, whether it named itself, the tool and the approval; reads and session actions stay in the local log only), plus each switch change and each member's trust grant and removal on a team vault. Team admins can allow or block agent trust for their team's vaults. The backend gains the policy field. Blocking ends trust on that team's vaults (a lost-rights trigger).

**Blocked by:** 063 (Grant and remove trust)

**Status:** done (built and tested)

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Server: the policy field is enforced: a member cannot grant trust when the admin has blocked it.
- [x] Unit: turning the policy off ends trust on that team's vaults.
- [x] Live suite `trust`: admin blocks, trust ends.
- [x] What agents do in a team vault goes to the team audit log at the decided detail.
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (the team trust policy check) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
