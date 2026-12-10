# 015a: Signing out locks every open vault

**What to build:** Signing out of Conduit locks every open vault, personal and team, closes their sessions and denies the agent questions still waiting on them. Found while building 015: sign-out released the personal vault's device lease but left the personal vault unlocked and every team vault open. The socket stays up after sign-out (with no account the app counts as local mode), so an outside agent with "Allow external agents" on, and an agent Conduit started, could still list and read entries, and the window still showed the vaults open behind the sign-in screen. The same lock runs for every other end of the signed-in account: a forced sign-out (two-step sign-in required, suspended account), a session found ended when the window reloads, and another account signing in. Vaults opened in local mode (never signed in) stay open when the user signs in. The old rule (vault stays open and switches to owner claims after sign-out) came in with multi-device sync, where a signed-out device counts as Free and keeps its vault under an owner claim; locking makes that case moot, and owner claims still apply to vaults opened signed out. It stays on the private integration branch until the whole rework ships.

**Blocked by:** 015 (Migrate: locking works per vault), 016 (Migrate: open several vaults at once (sync slot and leases))

**Status:** done (built and tested)

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Before any fix: tests at the main-process seams show, after today's sign-out, which vaults main still holds unlocked, that an outside agent's socket request and a Conduit-started agent's request list entries, that no session closes, and fail for those reasons.
- [x] Before any fix: the reason the personal vault stayed unlocked is found in git history and stated, with whether it still holds.
- [x] Unit, at the sign-out flow: every open vault locks first, while the session can still release leases, then the lease release, then the sign-out.
- [x] Unit, at the account watcher: a signed-in account ending (signed out, or another account) locks; local mode, signing in and the same account refreshed do not; a failure is logged by name only and never throws.
- [x] Integration, at the socket request handler: after the Sign Out button, a forced sign-out and another account signing in, an outside agent and a Conduit-started agent get `VAULT_LOCKED` for entry list and entry info; both vaults' sessions close; waiting questions on both vaults are denied; the window is told the vaults locked.
- [x] Unit, at the auth service: an initialize that finds the signed-in account gone tells its listeners.
- [x] Renderer: the vault store shows every vault main locked as locked after sign-out.
- [x] Live suite `lifecycle`, scenario `sign-out-locks`: signed in, an outside agent lists entries; after sign-out it is refused, the lease is released and the window shows the hub, not the vault.
- [x] The features doc says signing out locks every open vault.
- [x] Nothing from this ticket goes to a public branch.
- [x] Mutation run (StrykerJS, security config) on the new security parts (the sign-out lock decision and watcher, and the sign-out flow, added to `securityParts`) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
