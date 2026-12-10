# 105: Saved secrets are write-only in the window

**What to build:** Decided by the owner on 2026-12-03 (D22 in the build README). The window part of the app never receives a saved secret of any entry type: passwords, private keys, passphrases, TOTP seeds, secret notes fields that are masked, and their history. The editor shows that a secret is saved and lets the user type a new one or clear it, but never loads the old value. The entry page gets only the current TOTP code, not the seed. Copy, type and reveal (where kept) happen in the main process: reveal shows the value in a main-owned surface or is replaced by Copy. Password history shows dates and lets the user copy or restore an old value through the main process. The picked stored login (`credentialId`) is checked to be a credential.

**Blocked by:** None (can start immediately)

**Status:** done (built and tested)

- [x] Tests written first
- [x] Unit tests: no IPC answer or message to the window holds a saved secret, for every entry type
- [x] Editing keeps an unchanged secret, replaces a typed one, clears on request; sync and history still correct
- [x] TOTP code shown and refreshed without the seed reaching the window
- [x] Live watch extended to editor, entry page and history; finds no saved secret (self-check proves it would)
- [x] Security parts at 80 percent mutation
- [x] Live suites `terminals smoke mcp sync` pass
