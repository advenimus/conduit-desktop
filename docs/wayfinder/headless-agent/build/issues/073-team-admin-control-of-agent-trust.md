# 073: Team admin control of agent trust

**What to build:** Design decision needed from the owner first: The team admin policy for agent trust: its backend field, its screens, and how much detail the team audit log records for agent actions. (Decision D12 in the build README.) Team admins can allow or block agent trust for their team's vaults. The backend gains the policy field. Blocking ends trust on that team's vaults (a lost-rights trigger).

**Blocked by:** 063 (Grant and remove trust)

**Status:** needs-owner-decision

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Server: the policy field is enforced: a member cannot grant trust when the admin has blocked it.
- [ ] Unit: turning the policy off ends trust on that team's vaults.
- [ ] Live suite `trust`: admin blocks, trust ends.
- [ ] What agents do in a team vault goes to the team audit log at the decided detail.
- [ ] Mutation run (StrykerJS, security config) on the security parts touched here (the team trust policy check) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
