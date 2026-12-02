# 098: Paid gate for pairing and the Free plan sheet

**What to build:** Design decision needed from the owner first: How the pairing paid gate is enforced, and where "See plans" leads for Free users (within App Store rules). (Decision D18 in the build README.) Pairing is for Pro and Team. Free users see the Chats row, and tapping it opens a plan sheet. When a paid plan ends, pairings stop working but are kept, and work again on renewal.

**Blocked by:** 089 (Pair a remote from the host), 093 (iOS Chats area behind Face ID or passcode)

**Status:** needs-owner-decision

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** HITL (App Store review rules for pointing Free users to plans)

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Server: pairing is refused on Free; lapsed pairings stop and resume on renewal.
- [ ] Unit: the host stops serving a lapsed pairing.
- [ ] iOS package tests: Free users get the plan sheet.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
