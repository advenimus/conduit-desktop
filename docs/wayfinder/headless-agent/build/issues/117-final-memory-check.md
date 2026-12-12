# 117: Final memory check

**What to build:** The end-to-end check for memory, run once 106 to 116 are merged. The live suite `memory` runs in full: every scenario from 106 to 115. The suites memory touches run too: `chats`, `scheduled`, `trust`, `sync` and `mcp`. A live check reads the raw personal vault file and the raw team row on the server and finds no memory text. A mutation run covers the sealing of memory text, the no-secrets check and every who-may-save check (Conduit chat only, memory off, reach and memory home, team role, team switch). The real-provider suite gets a few memory scenarios on each provider: remember a preference, forget it, and a one-time task that is not saved. The spec's Part 3 is corrected to what was built.

**Blocked by:** 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116

**Status:** built on its own branch (`build/mem-117`); all checks done

**Phase:** Memory

**Type:** HITL (provider sign-in on the test Mac)

- [x] Live suite `memory` passes in full.
- [x] Live suites `chats`, `scheduled`, `trust`, `sync` and `mcp` pass.
- [x] Live suite `memory`: after saving, editing and syncing memories in a personal vault and a team vault, a read of the raw personal vault file and of the raw team rows on the server finds no memory text and no earlier revision of it.
- [x] Mutation run (StrykerJS, security config) on the sealing of memory text, the no-secrets check and every who-may-save check reaches 80 percent; every surviving mutant is killed by a new test or noted harmless with a reason.
- [x] Real-provider suite: on Claude and on Codex, "remember that" saves a memory a new chat loads; "forget that" removes it; a one-time task is not saved.
- [x] Spec Part 3 and the features list match what was built.
- [ ] Merged to the private integration branch, tests green, type check and build pass.

## Results (2026-12-12, this Mac, local Appwrite)

**Live suites.** `memory` 16 of 16 (the new `raw-data` scenario included), `chats` 24 of 24, `scheduled` 13 of 13, `trust` 18 of 18, `sync` 9 of 9, `mcp` 14 of 14. `chats/rewind-branch` failed first, twice, and was fixed (below); after the reducer fix below `chats`, `memory` and the real-provider scenarios were run again.

**Raw data.** Scenario `memory/raw-data`: one admin on two computers with a personal vault, a team vault with an editor. The agent saves and corrects a personal and a team memory; a person edits the personal one on the second computer and the team one as the editor; each edit reaches the first computer. The raw personal vault file (with `-wal`, `-shm`), open and again after both computers lock it, and every team row on the server (`vault_entries`, `vault_audit_log`, `vault_folders`) hold none of the six texts (distinct words from every revision). Controls: the personal file holds the plain key `memory_text`, and the server has the team memory as a row named "Memory" with a sealed config.

**Fixes found on the way.**
- `chats/rewind-branch` read the Claude stand-in's session ids as one flat map. Ticket 106 made it a map per listed recording, so the scenario read `undefined`. Test-side fix (`ids[0][...]`), the stand-in is right.
- Real Claude showed the `memory_save` card as "Did not finish" and an empty agent message after it. Root cause: `tool_result` finished a call only in the last message; the "Memory saved" note is added while the call still runs, so the result went to a new empty message and the call stayed running until the turn ended (`chat-events.ts`, `withToolResult`). Fixed in the reducer, test first (`chat-events.test.ts`). The stand-in suites missed it because their agent calls memory over a separate MCP client, so no call card sits next to a note. Same cause for any note added between a call and its result (memory offer card, notices): all covered by the fix.

**Mutation (StrykerJS, security config, 80 percent per file).** First run on the parts not yet in scope: `team-memory-reader.ts` 0 (no test), `handlers/memory.ts` 76, `memory-home.ts` 74, the rest 81 to 98. New tests (`memory-manage-rules`, `memory-store-rules`, `memory-home-rules`, `team-memory-reader`, `memory-roles`, `memory-review`, `server-memory`) brought every file above the mark, and all joined `stryker/scope.mjs`. Final score 95.6 over 29 files:

| File | Score | File | Score |
|---|---|---|---|
| memory-seal | 100 | memory-review | 95.2 |
| memory-secrets | 95.8 | memory-manage (move, Keep, Undo) | 94.9 |
| memory-key-change | 100 | memory-store | 95.0 |
| memory-off | 100 | memory-roles | 95.5 |
| memory-reach | 97.1 | memory-overview | 98.4 |
| memory-audit | 100 | memory-home-choice | 92.9 |
| memory-tidy | 98.9 | memory-home-offer | 90.4 |
| app-memory | 100 | memory-home | 88.6 |
| default-home | 94.0 | ipc/team-memory-reader | 100 |
| ipc-server/handlers/memory | 95.3 | | |

Survivors noted harmless: sort comparators for display order only (`memory-store` `memoryEntriesOf`, `memory-home`); the team filter before `logAudit` in the handler (`logAudit` skips a vault with no team on its own); `if (change)` for a held save, which always makes a new memory; the `chooseVault` use word and the empty-name default in `landingVault` (`requested` that matches no vault is a no-op in `refuseUnreachable`); `last_editor?.at ?? ''` (a valid memory always has a last editor); `catch {}` blocks that return the same as the code after them (`hasEntry`, `keptTextOf`'s null check inside its own try); message-only strings in `memory-home-offer` and `memory-home-choice`; `default-home` `startup ?? []`.

**Real-provider suite.** Claude Code 2.1.346 and Codex 0.177.3 were signed in on this Mac. New scenarios `claude-memory` and `codex-memory` (devices `rp10`, `rp11`): "Remember that" saves one memory, a one-time task saves nothing, a new chat loads it ("1 memory loaded") and uses it, "Forget that" removes it. Claude passed on the third run (the first two found the wait and the reducer bug above); Codex ran once and passed (30 s).

**Docs.** Spec Part 3 now says: `replaces` takes one id (merging is `memory_tidy`); the memory home default is the first personal vault that opens at start, else the personal vault opened last; a tidy's merge hands uses to the first memory; the who-may-save order includes the no-home card and holds forget and tidy to the team checks; the mutation scope. `docs/FEATURES.md` home wording matches. The verify skill and README count 193 scenarios; README has a `memory` row and the two real-provider scenarios.
