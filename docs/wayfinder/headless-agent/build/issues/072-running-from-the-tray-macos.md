# 072: Running from the tray (macOS)

**What to build:** Decision D11: the window adds no separate notice that trusted vaults stayed open after window close, screen lock or idle; the tray's open-vault count is the one summary while the window is closed (decided by default on 2026-12-03 while the owner was away; the owner may revisit). Conduit keeps chats and sessions running from the tray with no window. The tray shows a count of waiting questions and how many vaults are open; its menu lists only chats that need you or are working, plus Show Conduit and New chat. It can start at login, and Quit says what it will stop. Desktop notifications tell you when an agent needs you.

**Blocked by:** 039 ("Needs you" view and in-app notices), 066 (Trusted vaults stay open on window close and screen lock)

**Status:** done (built and tested)

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

**Findings:** check 061, [findings/061-keychain-gap-and-team-vaults.md](../findings/061-keychain-gap-and-team-vaults.md) (the tray's open-vault count must include trusted team vaults that stay open; saved chats and the activity log rely on the login keychain staying unlocked while the screen is locked, assumed, owner's check step 6).

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: the tray count matches waiting questions; a normal question's notification offers Once, Deny and Open chat; an always-ask notification offers only "Open to answer"; a newly opened window lists live sessions and waiting questions.
- [x] Live suite `trust`: chats keep running with the window closed.
- [x] Live suite `approvals`: a question with no window open is answered from a notification.
- [x] Questions are never auto-denied for lack of a window.
- [x] Merged to the private integration branch, tests green, type check and build pass.
