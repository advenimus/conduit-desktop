# 082: Desktop final integration check

**What to build:** The whole desktop rework is checked together before it leaves the private integration branch.

**Blocked by:** 009 (Remove the startup hold after automatic unlock), 010 (Desktop action log), 024 (Contract: remove the single active vault), 028 (Check: the iOS app against an account whose desktop has several vaults open), 029 (Remove the six other terminal agents), 041 (Screenshots in saved chats and the 30-day drop), 045 (Codex approvals), 048 (Rewind for Codex chats), 050 (Sessions belong to one chat), 051 (Vault reach per chat), 053 (Terminal chats), 054 (Provider and model per chat; "Start a chat about this asset"), 055 (Use your own API key), 065 (Trust-ending triggers), 073 (Team admin control of agent trust), 074 (Windows Hello start unlock), 075 (Windows and Linux running without a window), 076 (Soaks of 30 minutes and 2 hours on a packaged, signed macOS build), 079 (Missed runs catch up once), 080 (Creating or changing a schedule is always-ask), 081 (Paid plan gate for scheduled chats)

**Status:** done; owner or hardware step left: second full live run, two real Codex runs

**Phase:** Phase 5: Scheduled chats

**Type:** HITL (provider sign-in for the real-provider suite)

- [ ] Live: the full `npm run verify` passes.
- [ ] Real-provider suite: a few chats per provider on the signed-in test Mac pass.
- [x] Mutation: a full run of the security config passes at 80 percent.
- [x] The features doc is reviewed against what was built.
- [x] The release notes file for the desktop release is written.
- [x] Nothing is pushed to the public repo until the owner says the whole rework is ready.
- [x] Merged to the private integration branch, tests green, type check and build pass.
