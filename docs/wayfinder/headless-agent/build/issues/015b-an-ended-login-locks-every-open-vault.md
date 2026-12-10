# 015b: An ended login locks every open vault

**What to build:** When the server ends the signed-in session while the app runs, the app treats it exactly like a sign-out: every open vault locks, their sessions close, waiting agent questions are denied, and the sign-in screen says why. Found while building 015a: sign-out locked every vault, but a session the server ended (the user signed out everywhere from the website, an admin removed the session, the session expired, or the account was deleted or blocked) went unnoticed until a window reload or restart. Until then main acted signed in and the vaults stayed open to an outside agent.

Root cause: main learned that the session was gone only in `AuthService.initialize`; every refused call while running (a lease heartbeat, any api call) was handled as a passing failure, and nothing asked the server whether the session still existed.

What the local Appwrite answers, proven by a run against the local stack with throwaway users:

| Case | Account check (`account.get`) | api function call (`createExecution`) |
|---|---|---|
| Valid session | the user | 200 |
| One session revoked, all sessions revoked, account deleted, or a made-up secret | 401 `general_unauthorized_scope` | 401 `user_unauthorized` |
| Account blocked | 403 `user_blocked` | 403 `user_blocked` |
| Offline | `TypeError: fetch failed`, no status | the same |

An expired session takes the same path as a revoked one: Appwrite's session lookup (`User::sessionVerify`) skips a session whose `expire` has passed, so the caller becomes a guest (read in the running stack's source, not reproduced, since the session length is a console setting).

Signal: every api call already goes through one transport in `AuthService`. A 401 or 403 there asks the account check once (shared between calls, at most once every 15 seconds), and only the account check's answer decides: 401 `general_unauthorized_scope` or 403 `user_blocked` signs out. A 403 from the api function's own row rules or a 401 for a pending second sign-in step does not. Lease heartbeats run every 30 seconds while a vault is open, so detection there takes under a minute. A light account check every 5 minutes covers an app that makes no calls (no vault open, or a vault with no lease). Detection calls `authService.signOut(reason)`, so the 015a account watcher does the locking: one code path.

**Blocked by:** 015a (Signing out locks every open vault)

**Status:** done (built and tested)

**Phase:** Phase 2: Multi-vault app and the new layout

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Before any fix: a run against the local Appwrite shows what the account check and an api call answer for a revoked session, all sessions revoked, a deleted account, a blocked account and being offline.
- [x] Unit, at the answer rule: 401 `general_unauthorized_scope` and 403 `user_blocked` end the login; offline, a timeout, a 5xx, a 429 rate limit, a pending second sign-in step, a 401 of another kind and a plain object shaped like the answer do not.
- [x] Unit, at the watch: a confirmed ended answer signs out once; a live session, offline, a timeout, a server error and a rate limit keep the login and log the error name only; local mode checks nothing; a login replaced during the check is kept; refused calls that arrive together share one check; the scheduled check runs every 5 minutes and stops when stopped; a failed sign-out is logged by name and never throws.
- [x] Integration, at the auth service: a refused api call confirmed by the account check signs out with the plain reason and tells listeners; a live session stays signed in; a server error, a rate limit and a call that never reached the server do not check the account; local mode makes no call.
- [x] Live suite `lifecycle`, scenario `ended-login-locks`: signed in with a vault open, an outside agent lists entries; after the server ends every session of the user, the vault locks, no vault is listed open, the outside agent is refused with no vault data, and the sign-in screen shows the reason.
- [x] The user sees: "You were signed out because your session ended. Sign in again to keep going."
- [x] The features doc says a session ended on the server signs out and locks every vault, and that offline, timeouts, server errors and rate limits never do.
- [x] Nothing from this ticket goes to a public branch.
- [x] Mutation run (StrykerJS, security config) on the new security part (`electron/services/auth/ended-login.ts`, added to `securityParts`) reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Merged to the private integration branch, tests green, type check and build pass.
