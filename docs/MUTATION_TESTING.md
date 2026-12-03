# Mutation testing (desktop)

Mutation testing changes small pieces of the code (flips a `>` to `>=`, empties a string, removes a call) and reruns the tests. If a test fails, the change (a "mutant") is killed. If every test still passes, the mutant survived, which means the tests would not notice that bug. The mutation score is the share of mutants killed.

The desktop app uses [StrykerJS](https://stryker-mutator.io/) with the Vitest runner. Everything lives in `stryker/`.

## Two configs

| Config | Command | Mutates | Fails the run |
|---|---|---|---|
| Security | `npm run test:mutation` | `securityParts` in `stryker/scope.mjs` | Below 80 percent |
| Report-only | `npm run test:mutation:report` | `reportAreas` in `stryker/scope.mjs`, minus tests and security parts | Never |

Security parts are the code that keeps secrets and agent actions safe: the secret typing rule, trusted vault unlock and what ends it, approval rules, pairing and its encryption, the "Allow external agents" switch and the external agent approval mode, chat storage encryption and scrubbing. A module joins `securityParts` once its tests reach 80 percent. Each surviving mutant is either killed by a new test or noted as harmless with a reason in the ticket or PR.

Report-only areas start with `electron/ipc-server/` and `electron/services/secrets/`. Add an area to `reportAreas` when a ticket asks for a report-only mutation run on it. A whole-repo run is not supported: many tests read source files as text (mirror checks, drift checks, generated-file checks such as the icon packs), and they fail once Stryker instruments those files.

The list starts with `electron/services/secrets/secret-resolver.ts` (85.14 percent on the first run). The approval queue (`electron/services/approval-queue.ts`, which replaced `reveal-approvals.ts`, 51.61 percent before) and the vault naming its questions use (`electron/services/question-vault.ts`) joined at 100 percent. The "Allow external agents" switch (`electron/ipc-server/external-agents.ts`, 100 percent) and the request caller marking (`electron/services/request-caller.ts`, 100 percent) joined at their first run; the session tokens (`electron/services/agent-session-tokens.ts`) joined at 94.12 percent, with one harmless survivor: dropping `typeof raw === 'string'` from `isValid` changes nothing, because the set holds only strings, so a non-string is never found in it. The secret typing rule joined with its guard: `electron/services/secrets/secret-typing-rule.ts` (98.92 percent), `electron/ipc-server/secret-destination.ts` (98.06) and `electron/ipc-server/secret-guard.ts` (88.51, up from 67.59). The external agent approval mode joined with its decision and gate: `electron/services/ai/approval-mode.ts` (100 percent), `electron/ipc-server/external-agent-gate.ts` (100) and `electron/ipc-server/request-classes.ts` (99.14), with one harmless survivor: dropping `if (tool === null) return 'always-ask'` changes nothing, because the class map already makes a name it does not hold always-ask. Two survivors in the approval queue's `{ once: true }` on the asker's stop signal are harmless too: an abort signal fires once, and a second answer to a question is ignored. Measured baselines of other security code, to lift before it joins the list: Inline secret masking joined at its first run: `electron/services/secrets/inline-secrets.ts` (86.96 percent) and `electron/ipc-server/inline-secret-guard.ts` (93.75).
Several vaults opening at start joined with the start plan (`electron/ipc/startup-plan.ts`, 97.06 percent: which vaults open, in what order, which unlock by themselves, what is skipped) and the per-vault automatic tries (`electron/ipc/startup-attempts.ts`, 97.96). Their survivors are harmless: a team item has no path or lineage, so dropping the team checks in `sameVault` or `autoIdsOf` gives the same answer; an automatic step always has a lineage, so its null check never decides; a vault with no lineage is never in the re-armed set either way; and the empty-list fallbacks only feed `flatMap` items that yield nothing. Several vaults open at once joined with its decision logic: the lease call queue (`electron/services/vault-session/lease-call-queue.ts`, 100 percent), the shared Realtime subscription (`realtime-shared.ts`, 96.67), the one device-cap notice (`device-cap-notice.ts`, 93.94), busy per vault (`electron/services/sync/app-sync-busy.ts`, 100), the vault slots (`app-sync-slot.ts`, 96.49), the personal vaults and quit budget (`app-sync-vaults.ts`, 88.57) and the registry's personal entries (`electron/services/personal-open-vault.ts`, 97.37). Their survivors are harmless: the close kind `'lock'` mutated to an empty string still locks (only `'quit'` quits), the device-cap filter's channel and first-notice checks give the same answer for every real event, quit with nothing open returns `'done'` either way, and the rest are log text.
Backups per open vault joined with their two decisions: which vault's backups run and stop (`electron/services/vault/vault-backup-set.ts`, 97.37 percent) and which vault a restore writes into (`electron/services/vault/restore-target.ts`, 98.48). Both survivors are harmless: `matches.length > 1` mutated to `>= 1` is only reached after the exactly-one case returned, and `Buffer.from(value, '')` falls back to UTF-8, the encoding it replaces.
The ended login check joined at 97.18 percent: which account check answers end a login, and the check that runs after a refused call and on a schedule (`electron/services/auth/ended-login.ts`). Both survivors are harmless: the timeout error's message is never shown or logged (only its name is), and dropping `unref()` on the scheduled check only matters for a process exiting with nothing else to do, which the app never does while signed in.
Session requests acting in the vault the session was opened from joined with the typed-secret detection the guard and the vault choice share: `electron/ipc-server/session-vault.ts` (96.59 percent) and `electron/ipc-server/typed-secrets.ts` (92.06, moved out of `secret-guard.ts`). Their survivors are harmless: the vault use `'one'` mutated to an empty string behaves the same in `chooseVault` (only `'optional'` and `'every'` are told apart), a session request always has a payload once it names a session, and in the typed-secret detection a field list, decoded text or byte check that holds no ref still yields no ref. In `secret-destination.ts` the checks that read a session's asset only from the vault the secrets come from now also hold in the rule itself (`belongsTo` compares the vaults), so mutants that drop them give the same verdict.
Removing the single active vault joined the personal vault a backup, sync, Touch ID, rename or password call names (`electron/ipc/personal-target.ts`, 97.78 percent; its message survivor is killed by an exact-text check since) and removed `electron/services/question-vault.ts`, which read the vault in front. The re-run of the parts it touched kept every one above the mark (95.73 percent in all: `request-vault.ts` 97.63, `vault-choice.ts` 100, `named-vault.ts` 97.67, `app-sync-vaults.ts` 87.10). The new survivors are harmless: `listedVault` with an id that is not text finds no open vault either way, and cancelling the open in progress with none running closes nothing either way.
The OS secure store on its async calls joined with the saved sign-in session: `electron/services/secure-store/secure-store.ts` (100 percent: sealing, opening, sealing again after the store's key changed, availability) and `electron/services/auth/session-file.ts` (94.74). The agent activity log store (`action-log-store.ts`) now runs every call in order and stays at 93.78; every survivor is in code this change did not touch. The one survivor in the session file is harmless: `Buffer.from(text, '')` falls back to UTF-8, the encoding it replaces.
The saved unlock store joined at 93.14 percent, up from 69.18: `electron/services/vault/auto-unlock-store.ts` (each startup vault's master password sealed for automatic unlock; its listing, removal, Windows folder and envelope check). Its tests found that removing one vault's saved unlock reported true when there was none, so making your own copy of a startup vault with no saved unlock said automatic unlock was turned off; removal now counts only files that were there. The 21 survivors are harmless. In the envelope check, dropping the type checks on `v`, `lineageId` and `backend`, or the `typeof raw !== 'object'` half, gives the same answer: the read compares all three to the expected values right after and logs the same line, and a body that is a string has none of the fields. `sealedAt` is never read back. With no `LOCALAPPDATA` on Windows the store is never usable and `fs.existsSync(null)` is false, so dropping the `file === null` and `d === null` checks in the seal, read, `hasEntry` and listing still refuses, reads nothing and lists nothing. The list fallback after a failed listing only feeds paths that do not exist to a forced removal, and the default `keep` and the `keep === null` list only add a lineage no vault has. A forced or plain removal of the temp file after a failed write differs only when there is no temp file, and that error is caught. A Linux store with no backend name throws when called without `?.`, and that is caught as `'unknown'`, the same answer.
Sessions that end leaving the session record joined at 100 percent: `electron/services/session-ends.ts` (each session reported ended once, and the record forgetting every session its manager reports ended), which keeps the record the lock scope and the secret typing rule read in step with the sessions that are really open.
The user's own Claude Code and Codex joined with two parts: the environment they run with, built from an allow list so a stray API key or token never reaches them (`electron/services/ai/providers/provider-env.ts`, 100 percent), and the sign-in method read from what each program reports, keeping no email, organisation or user id (`electron/services/ai/providers/sign-in.ts`, 97.86). The allow list is built inside the function rather than at load time, so each name is a mutant the tests reach. The three survivors in `sign-in.ts` are harmless: text that is not JSON falls through to the object check, which also answers null, when its `catch` is emptied; dropping `value !== null` returns the same null, since `typeof null` is `'object'`; and dropping `keySource !== undefined` leaves `API_KEY_SOURCES.has(undefined)`, which is false.

Terminal chats joined with how they start (`electron/services/ai/terminal-chat-launch.ts`, 100 percent: the install the check found, the provider environment, a terminal chat token, and no token when the program cannot start). Telling a terminal chat's token from a native chat's lifted the parts it touched: the session tokens (96.15 percent), the "Allow external agents" switch and caller (`external-agents.ts`), the gate (100) and the action log (`action-logging.ts` 100, `action-record.ts` 99.12, its two survivors from before). The token survivor is the same harmless one as before, now in `holderOf`: the map holds only strings, so a non-string is never found in it.

Codex chats joined with two parts: the settings every Codex chat sends and the check of Codex's answer to them (`electron/services/ai/codex/codex-chat-settings.ts`, 98.89 percent: the built-in tools off, the user's own config and MCP servers cancelled, Conduit's server under a free name with its tool timeout, and the reviewer, sandbox and instruction files Codex reports), and the answers to the questions Codex sends a chat (`electron/services/ai/codex/codex-server-requests.ts`, 100: every one a no, never an "always", anything else an error). The one survivor is harmless: dropping `v !== null` from the answer check's object test returns the same null, since `typeof null` is `'object'`.

Claude chat tool calls asking the user joined with four parts: the passes a user's Once opens for one call (`electron/services/chats/tool-call-passes.ts`, 100 percent), the chat's tool approval callback (`electron/services/chats/chat-tool-approval.ts`, 97.26), the main-process check of a chat's requests (`electron/ipc-server/chat-call-gate.ts`, 100) and the question built from an MCP tool call (`electron/ipc-server/tool-call-question.ts`, 97.10). The survivors are harmless: dropping the second "chat ended" check in `end()` only calls the release and the deny again, which find nothing left to do; reading a closed session as type `""` instead of `ConnectionClose` still finds the session by its `connection_id`, so the same vault and asset are named; and dropping `?.` on the vault in the entry name lookup throws inside the `try`, which answers null as before.

Take over and Hand back joined with three parts at 100 percent: who drives each open session and Take over and Hand back themselves (`electron/services/session-drivers.ts`), the refusal of every agent's acting request on a session the user took over (`electron/ipc-server/taken-over.ts`), and telling an agent's input to a web page from the user's (`electron/services/web/agent-input.ts`). The taken-over check keeps two guards that each stop a session replaced under the same id from staying taken over (the record's identity, and forgetting the session when the record changes); the tests reach each one on its own.

| Module | Score | Survived | No coverage |
|---|---|---|---|
| `electron/services/secrets/secret-scrubber.ts` | 72.97 | 19 | 1 |
| `electron/ipc-server/vault-guard.ts` | 68.92 | 14 | 9 |

## Incremental and full runs

Both configs run incrementally by default. Stryker keeps the last results in `reports/mutation/<config>/stryker-incremental.json` and on the next run re-tests only mutants in code or tests that changed. The first run on a machine has no results file, so it tests everything.

```bash
# Before merging a change to a security part (incremental)
npm run test:mutation

# Nightly or before a release (full: every mutant re-tested)
npm run test:mutation -- --force

# Report-only areas (incremental)
npm run test:mutation:report

# Report-only areas (full)
npm run test:mutation:report -- --force
```

`--force` still writes the results file, so the next incremental run starts from it.

For a one-off look at a single file, pass `--mutate` and a separate results file so the stored results stay intact:

```bash
npm run test:mutation:report -- --mutate electron/ipc-server/secret-guard.ts --incrementalFile reports/mutation/scratch.json
```

To check the setup without testing mutants, add `--dryRunOnly`. It instruments the files and runs the tests once.

## Reading the results

- The terminal prints a table per file: score, killed, timed out, survived, no coverage, errors. Survivors are listed above it with file, line and the change.
- The HTML report is at `reports/mutation/<config>/mutation.html`.
- Timed-out mutants count as killed (the change made the code hang).
- "No coverage" mutants are in code no test runs. They count against the score.

## How the runs are set up

- `stryker/vitest.config.ts` extends the root `vitest.config.ts` for Stryker only. Instrumented code is several times slower, so it raises the test timeout to 60 seconds and skips wall-clock budget tests (tests named "... within budget", "... quickly", "... in reasonable time", "... in a bounded time"; see `stryker/skip-timing-tests.ts`). Those measure speed, not behaviour, and the normal suite still runs them. Name new timing tests the same way.
- `vitest.related` is on, so each run only loads tests that import the mutated files, directly or through other modules.
- Stryker copies the repo into `.stryker-tmp/` and deletes it after a successful run. A failed run leaves it behind; it is gitignored and the root Vitest config skips it. Delete it by hand if it gets large.
- Stryker reruns only Vitest tests in this repo. The MCP server (`mcp/`) and the backend (`appwrite/`) are not covered by these configs.
