# 098: Paid gate for pairing and the Free plan sheet

**What to build:** Decided by the owner on 2026-12-03: see D18 in the build README. Pairing is for Pro and Team. Free users see the Chats row, and tapping it opens a plan sheet. When a paid plan ends, pairings stop working but are kept, and work again on renewal.

**Blocked by:** 089 (Pair a remote from the host), 093 (iOS Chats area behind Face ID or passcode)

**Status:** ready-for-agent (server, relay and host side built; iOS plan sheet open, waits for 093)

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** HITL (App Store review rules for pointing Free users to plans)

**Host side (built 2026-12-03, branch `build/096-098-host`).** The relay gate (088) and the Free refusal of `pairing_start` (089) were there. Added: the server function `pairing_allowed` (`{allowed}`, the relay's rule); the host asks it before serving a phone, at most once a minute, again at once when the relay refuses the plan or the account changes, and offline reads the plan it last read (profile, else the cached tier copy up to 7 days, now with `pairing_enabled`), by the same rule as scheduled chats (shared in `electron/services/auth/plan-feature.ts`). On a lapsed plan every request is answered `plan_needed` and watches end; pairings and keys are kept and served again on renewal. The phone's contract (relay `403`/`4403` or `plan_needed` shows the plan sheet, plain text, no buy link or button) is in `docs/REMOTE_LINK.md`, "Plan needed".

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Server: pairing is refused on Free; lapsed pairings stop and resume on renewal. (`appwrite/tests/unit/relay-access.test.ts`, `pairing.test.ts`; live `pairing` `free-plan-cannot-pair`, `lapsed-plan-stops-and-resumes`.)
- [x] Unit: the host stops serving a lapsed pairing. (`host-link.test.ts` "the paid gate on the host", `host-links.test.ts`, `pairing-gate.test.ts`, `pairing-plan.test.ts`.)
- [ ] iOS package tests: Free users get the plan sheet. (Open: iOS side, after 093; the sheet's wording needs the owner's App Store check.)
- [ ] Merged to the private integration branch, tests green, type check and build pass.
