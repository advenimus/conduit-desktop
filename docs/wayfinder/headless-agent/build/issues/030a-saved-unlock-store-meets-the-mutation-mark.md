# 030a: The saved unlock store meets the mutation mark

**What to build:** The saved unlock store (`electron/services/vault/auto-unlock-store.ts`) keeps each startup vault's master password sealed by the OS secure store, so the vault opens by itself at start. Found while building 030: the store moved to the async secure-store API but is not in `securityParts`, and its mutation score is 69.18 percent. Survivors sit in file listing, removal, the Windows folder path, and how a saved envelope is checked. Tests are added until it reaches the mark, with the behaviour asserted as `docs/AUTO_UNLOCK.md` documents it. A survivor that shows a real fault (an envelope check that accepts what it should refuse, a removal that leaves a saved password behind or reports one that was never there) is fixed test-first. It stays on the private integration branch until the whole rework ships.

**Blocked by:** 030 (Prefactor: move every stored-secret caller to the async OS secure-store API)

**Status:** done (built and tested)

**Phase:** Phase 3: Native Claude and Codex chats

**Type:** AFK

- [x] Tests below are written test-first with the mattpocock-skills:tdd skill, one at a time, red then green.
- [x] Unit: removing one vault's saved unlock reports true only when it had one; removing all takes saved unlocks and stray temp files, counts only saved unlocks, and leaves other files; a folder or file that cannot be listed or removed is logged by error name only.
- [x] Unit: a saved envelope with a password or user id of the wrong type, or a body that is not an envelope, reads as unreadable and the file is kept.
- [x] Unit, through the injected platform, env and fs seams (no Windows machine needed): Windows keeps entries under `LOCALAPPDATA`, sets no POSIX modes, and with no `LOCALAPPDATA` reads, writes and removes nothing.
- [x] Unit: the file is written to a temp file, flushed, closed and renamed; a failed write closes the temp file and leaves none behind; the folder is tightened to 0700 and excluded from Time Machine only when this seal created it.
- [x] Unit: no log line carries the password.
- [x] Mutation run (StrykerJS, security config) on `auto-unlock-store.ts`, added as a new line at the end of `securityParts`, reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason in `docs/MUTATION_TESTING.md`.
- [x] Any product fix runs the live suite `lifecycle` (startup vault and automatic unlock) green.
- [x] Nothing from this ticket goes to a public branch.
- [x] Merged to the private integration branch, tests green, type check and build pass.
