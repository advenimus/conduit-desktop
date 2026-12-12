# 116: Phone and older apps check

**What to build:** Make sure memories cause nothing odd outside the new desktop (spec M4.11), and give the iOS app its contract. Write the memory contract document beside the knowledge base contract: the record, the sealing of memory text and history with the vault's key (the format the vault crypto uses for passwords), the per-memory conflict rule, the hide rule, the load order and cap, the review rules and the memory chat events, with the test vectors both apps run. It says how the phone will open memory text later: with the key it already uses for that vault's passwords (the personal vault's key, or the team vault's encryption key). Then check, with personal and team vaults that hold memories: the latest shipped desktop release and the current iOS app show no memory in any list, count, search, knowledge view or Home card; sync, backups and conflicts on other entries keep working; a memory changed on the new desktop syncs through an older app untouched. Check the phone side of the chat link: the phone skips the memory chat events, and a chat started from the phone loads memories. Findings are written up and linked from this ticket.

**Blocked by:** 106 (Save and load a memory in one vault)

**Status:** ready-for-agent

**Phase:** Memory

**Type:** HITL (the latest shipped desktop build and the iOS simulator)

- [ ] The memory contract document is written, including the sealing and how the phone will open memory text, with test vectors (sealed samples with a test key among them); the desktop runs them.
- [ ] iOS package tests run the memory hide vectors in the iOS repo and pass against the current iOS hide rule.
- [ ] Check: the latest shipped desktop release opens a personal vault and a team vault holding memories; no memory shows anywhere; editing and syncing other entries works.
- [ ] Check: the current iOS app syncs a personal vault holding memories; no memory shows anywhere; other entries edit and sync.
- [ ] Check: a memory edited on the new desktop while an older app has the vault open keeps its new text after both sync.
- [ ] Check: the phone's chat view skips the memory events with no error; a chat started from the phone loads memories and shows their notes on the desktop.
- [ ] Findings written up and linked here.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
