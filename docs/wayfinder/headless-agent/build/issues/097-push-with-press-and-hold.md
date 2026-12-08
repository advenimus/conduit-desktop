# 097: Push with press and hold

**What to build:** Decided by the owner on 2026-12-03: see D17 in the build README. Only three push messages are sent: "Your agent needs you", "Your agent replied" and "Your agent is done". They never name the host, the chat or the work. Press and hold fetches the real question from the host; an already answered one shows "Already answered".

**Blocked by:** 086 (Spike: push on iOS), 094 (Approve from the phone)

**Findings:** [086-push-on-ios.md](../findings/086-push-on-ios.md). Before building, settle: how the extensions get a relay credential (the JWT), the one-socket-per-side clash with the app's own link, and that Appwrite's APNs sender never sets `mutable-content` or a collapse id.

**Status:** ready-for-agent

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** HITL (Apple push certificates, iOS device)

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Server: push texts are only the three fixed messages.
- [ ] iOS package tests: press and hold fetches the question; an answered one shows "Already answered".
- [ ] Merged to the private integration branch, tests green, type check and build pass.
