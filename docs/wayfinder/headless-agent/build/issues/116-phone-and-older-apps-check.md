# 116: Phone and older apps check

**What to build:** Make sure memories cause nothing odd outside the new desktop (spec M4.11), and give the iOS app its contract. Write the memory contract document beside the knowledge base contract: the record, the sealing of memory text and history with the vault's key (the format the vault crypto uses for passwords), the per-memory conflict rule, the hide rule, the load order and cap, the review rules and the memory chat events, with the test vectors both apps run. It says how the phone will open memory text later: with the key it already uses for that vault's passwords (the personal vault's key, or the team vault's encryption key). Then check, with personal and team vaults that hold memories: the latest shipped desktop release and the current iOS app show no memory in any list, count, search, knowledge view or Home card; sync, backups and conflicts on other entries keep working; a memory changed on the new desktop syncs through an older app untouched. Check the phone side of the chat link: the phone skips the memory chat events, and a chat started from the phone loads memories. Findings are written up and linked from this ticket.

**Blocked by:** 106 (Save and load a memory in one vault)

**Status:** done; owner or hardware step left: older desktop with a team vault, Cloud Sync between older and new desktop, App Store build on a real phone (see TESTING.md)

**Phase:** Memory

**Type:** HITL (the latest shipped desktop build and the iOS simulator)

- [x] The memory contract document is written, including the sealing and how the phone will open memory text, with test vectors (sealed samples with a test key among them); the desktop runs them.
- [x] iOS package tests (app unit tests in the iOS repo, branch `build/116-memory-contract`) run the memory hide vectors in the iOS repo and pass against the current iOS hide rule.
- [ ] Check: the latest shipped desktop release opens a personal vault and a team vault holding memories; no memory shows anywhere; editing and syncing other entries works. Personal vault done on the shipped 0.18.3 app; the team vault is an owner check (TESTING.md).
- [x] Check: the current iOS app syncs a personal vault holding memories; no memory shows anywhere; other entries edit and sync.
- [x] Check: a memory edited (phone and older desktop; Cloud Sync with the older desktop is an owner check) on the new desktop while an older app has the vault open keeps its new text after both sync.
- [x] Check: the phone's chat view skips the memory events with no error; a chat started from the phone loads memories and shows their notes on the desktop.
- [x] Findings written up and linked here: [findings/116-phone-and-older-apps.md](../findings/116-phone-and-older-apps.md).
- [ ] Merged to the private integration branch, tests green, type check and build pass.
