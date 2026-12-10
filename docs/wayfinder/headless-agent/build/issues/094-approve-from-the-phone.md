# 094: Approve from the phone

**What to build:** Decided by the owner on 2026-12-03: see D16 in the build README. Normal questions take one tap from the phone. Always-ask questions need Face ID or the passcode each time. Each approval is bound to the approval id, the exact call and an expiry, and the host re-checks all three. A reveal approved from the phone goes to the agent, never onto the phone's screen.

**Blocked by:** 093 (iOS Chats area behind Face ID or passcode)

**Status:** done (built and tested)

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** AFK

**Host side built on 2026-12-03 (branch `build/094-host-approvals`); the iOS part is still open and waits for 093.** The host contract the phone follows is `docs/REMOTE_LINK.md`, "Answering a question": `question.get` and `question.answer`, each question carrying a `call` tag and an expiring `offer`, `verified` (`biometry` or `passcode`) required to allow an always-ask question, and a plain list of what the host enforces and what it trusts the phone's app for (that Face ID or the passcode was really asked). The iOS screens, the Face ID gate before sending `verified`, and the iOS tests below are for the phone build after 093.

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green. (Host side.)
- [x] Unit: the host refuses an approval with a wrong id, a different call, or past its expiry; the first answer wins across devices. (`remote-approvals.test.ts`, `host-link.test.ts`, `ipc/__tests__/remote-chats.test.ts`.)
- [x] iOS package tests: always-ask needs Face ID or passcode; a reveal shows nothing on the phone. (iOS branch `build/094-096-098-ios`, built 2026-12-07: `QuestionAnswersTests` (one tap bound to call and offer, Deny with its note, an always-ask allow only through the signed `QuestionApproval`, `expired` fetched again once, Already answered, nothing of a reveal's reply kept), `QuestionApprovalTests`, `ChatsWordingTests`. Live: two real hosts, Once allowed on one and Deny with a note on the other from the phone's Needs you across hosts.)
- [x] Live suite `pairing`: approve from the stand-in remote. (`approve-from-the-remote`, `first-answer-wins`, `reveal-goes-to-the-agent`.)
- [x] Mutation run (StrykerJS, security config) on the security parts touched here (remote approval binding and the Face ID gate) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason. (Host side met, see `docs/MUTATION_TESTING.md`; iOS: Muter on `QuestionAnswers`, `QuestionApproval`, `ChatsHub`, `HostLink`, see the iOS repo's `docs/MUTATION_TESTING.md`.)
- [x] Merged to the private integration branch, tests green, type check and build pass.
