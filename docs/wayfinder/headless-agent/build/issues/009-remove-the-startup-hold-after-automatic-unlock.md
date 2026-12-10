# 009: Remove the startup hold after automatic unlock

**What to build:** Today, after an automatic unlock at startup, agents wait until the user touches the app. That hold is removed (accepted risk AR6): with "Allow external agents" on, an external agent can use the vault right away, still under the external agent approval mode. With the switch off, external agents stay refused.

**Blocked by:** 008 (External agent approval mode and tool classes)

**Status:** done (built and tested)

**Phase:** Phase 1: Secret rule fix and external agent approval

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: after an automatic unlock, with the switch on, an external agent's call proceeds without waiting for user activity; with the switch off, it is refused as usual.
- [x] Live suite `startup`: the auto-unlock scenario that expected the hold is rewritten to expect no hold.
- [x] Live suite `mcp`: passes.
- [x] The hold code is deleted, not disabled.
- [x] The auto-unlock doc no longer describes the hold, and its line about where the reveal approval lives is corrected (it is in the main process).
- [x] Merged to the private integration branch, tests green, type check and build pass.
