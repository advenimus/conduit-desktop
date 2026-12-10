# 065a: Leaving a team ends trust

**What to build:** Leaving a team, or being removed from it, ends trust in that team's vaults on this computer, through the same ending path as the other lost-rights triggers (the record is cleared, the window is told, and with the window closed to the tray the vault locks). Found while building 065: the team rows the desktop already reads for the admin's agent trust setting (073) list a team's vaults only to its members, but a trusted vault missing from them read as "unknown", which never ends trust. Now a read that worked for the account still signed in and no longer lists a trusted team vault is a definite answer ("gone") and ends its trust. A read not done yet, a read that failed, a reply that is not a list of rows, rows read for another account, or a read that finished after a newer one started end nothing. No new polling: the existing checks (at start, on account change, when a team vault opens, before a grant, when Settings, Team opens, and every 5 minutes while a team vault is trusted or open) carry it. The desktop has no leave-team action or team membership push of its own; leaving and removal happen on the server (the `team_members` row goes, and with it the team and team vault rows the account can read).

**Blocked by:** 065 (Trust-ending triggers), 073 (Team admin control of agent trust)

**Status:** done (built and tested)

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: a read for this account that no longer lists the trusted team vault ends its trust and, with the window closed, locks it; with the window shown it stays open.
- [x] Unit: a read not done yet, a failed read, a reply that is not a list, rows for another account, and an older read finishing after a newer one end nothing.
- [x] Live suite `trust`, scenario `ends-on-leaving-team` (no longer pending): the admin removes the member; the member's trust ends and the vault locks with the window closed.
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (`team-trust-policy.ts`, `team-trust.ts`) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
