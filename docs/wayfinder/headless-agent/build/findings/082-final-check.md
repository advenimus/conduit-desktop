# 082 Desktop final integration check: results

Run 2026-12-08 on the integration branch (`build/082-final-check`, merged the same day).

## Results

- Unit tests: root 9,234 passed (3 skipped), `mcp` 372, server 139. Both type checks, `npm run build` and lint (0 errors) pass.
- Full `npm run verify`: 164 passed, 1 failed, 1 pending in 1,898 s.
  - The failure was `password/change-while-other-closed`: the harness's unlock helper read the page too early and took a "Syncing paused" dialog raised by the open vault for an unlock dialog. The app was right (screenshot). Helper fixed; the scenario then passed 4 of 4 and the suites it shares the helper with all pass.
  - Pending: the trust scenario where an outside agent reads a web session with the window closed. It needs a web entry opened by the user from its tab; its reason now says so.
- Full mutation run: 96.01% over 13,605 mutants. Every security part is at 80% or more; lowest `chat-record.ts` 82.00, `team-key-store.ts` 82.52. Recorded in `docs/MUTATION_TESTING.md`.
- Real providers (new opt-in suite `real-providers`, never part of `all`):
  - Claude Code 2.1.340: reply streams, a tool call asks and runs after Once, a chat comes back after a restart and continues. All pass.
  - Codex 0.174.0 (free plan): one reply run, pass. The tool-call and saved-chat runs are built but held back for the plan's limits: `node scripts/verify/run.mjs real-providers --only codex-tool-call --only codex-saved`.
  - Screenshots: `082-run/`.

## Found and fixed

- A Codex chat on a newer, untested Codex never showed the "newer than tested" note (D4, 044). The Codex chat start checked the version but did not pass the note on. Found by the real Codex run (0.174 against a tested 0.173). Both providers now share one helper.
- Public docs on this branch described what the secret rule does not cover. Reworded as rules.
- `docs/FEATURES.md` matched to the code; release notes `docs/releases/v0.19.0.md` written.

## Linked

- 028, the phone against a desktop with several vaults open: `028-ios-with-several-vaults.md` (no iOS fix needed).

## Still open

- The Codex tool-call and saved-chat runs on the real program.
- The pending trust scenario above.
