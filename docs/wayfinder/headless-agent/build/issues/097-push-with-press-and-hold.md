# 097: Push with press and hold

**What to build:** Design decision needed from the owner first: Notifications: a notification answered on the other device must update or vanish; clearing a phone notification the host already answered; the notification extension's limits and how it gets the pairing keys. (Decision D17 in the build README.) Only three push messages are sent: "Your agent needs you", "Your agent replied" and "Your agent is done". They never name the host, the chat or the work. Press and hold fetches the real question from the host; an already answered one shows "Already answered".

**Blocked by:** 086 (Spike: push on iOS), 094 (Approve from the phone)

**Status:** needs-owner-decision

**Phase:** Phone phase: Relay service, pairing, iOS Chats, push

**Type:** HITL (Apple push certificates, iOS device)

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Server: push texts are only the three fixed messages.
- [ ] iOS package tests: press and hold fetches the question; an answered one shows "Already answered".
- [ ] Merged to the private integration branch, tests green, type check and build pass.
