# 004: Prefactor: one approval queue with no timeout

**What to build:** Today's reveal approvals become one general approval queue that every later approval surface plugs into. Nothing is ever approved or denied by waiting, and nothing is auto-denied when no window is open.

**Blocked by:** 001 (Set up desktop mutation testing)

**Status:** done (built and tested)

**Phase:** Phase 1: Secret rule fix and external agent approval

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit (fake clock): a question waits however much time passes and is never approved or denied by time; the first answer wins and later answers are ignored; with no window open the question stays waiting instead of being denied; normal questions offer Once, This asset in this chat, or Deny with a note; always-ask questions offer only Once or Deny.
- [x] Every question names the vault.
- [x] The 60-second auto-deny and the deny-when-no-window rule are removed.
- [x] The existing approval dialog shows the new question shape.
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (the approval queue (first answer wins, no timeout, choices per question kind)) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
