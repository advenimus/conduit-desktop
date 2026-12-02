# 067: Web sessions in a hidden session host window (macOS)

**What to build:** Web sessions live in a hidden session host window that always holds the views, so they keep working and can be screenshotted with no visible window.

**Blocked by:** 056 (Prefactor: one main window reference)

**Status:** ready-for-agent

**Phase:** Phase 4: Trusted vaults and running from the tray

**Type:** AFK

- [ ] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [ ] Unit: background throttling is turned off at runtime after every load on each view and on the host; every capture has a timeout; hiding a view hands it back to the host window.
- [ ] Live suite `chats`: an agent web session works with the window closed.
- [ ] The host window outlives the main window.
- [ ] A capture that fails with "surface not available" retries once through the DevTools screenshot.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
