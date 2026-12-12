# 117: Final memory check

**What to build:** The end-to-end check for memory, run once 106 to 116 are merged. The live suite `memory` runs in full: every scenario from 106 to 115. The suites memory touches run too: `chats`, `scheduled`, `trust`, `sync` and `mcp`. A live check reads the raw personal vault file and the raw team row on the server and finds no memory text. A mutation run covers the sealing of memory text, the no-secrets check and every who-may-save check (Conduit chat only, memory off, reach and memory home, team role, team switch). The real-provider suite gets a few memory scenarios on each provider: remember a preference, forget it, and a one-time task that is not saved. The spec's Part 3 is corrected to what was built.

**Blocked by:** 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116

**Status:** ready-for-agent

**Phase:** Memory

**Type:** HITL (provider sign-in on the test Mac)

- [ ] Live suite `memory` passes in full.
- [ ] Live suites `chats`, `scheduled`, `trust`, `sync` and `mcp` pass.
- [ ] Live suite `memory`: after saving, editing and syncing memories in a personal vault and a team vault, a read of the raw personal vault file and of the raw team rows on the server finds no memory text and no earlier revision of it.
- [ ] Mutation run (StrykerJS, security config) on the sealing of memory text, the no-secrets check and every who-may-save check reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [ ] Real-provider suite: on Claude and on Codex, "remember that" saves a memory a new chat loads; "forget that" removes it; a one-time task is not saved.
- [ ] Spec Part 3 and the features list match what was built.
- [ ] Merged to the private integration branch, tests green, type check and build pass.
