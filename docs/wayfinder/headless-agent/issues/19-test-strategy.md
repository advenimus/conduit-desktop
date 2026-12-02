# Test strategy

Type: grilling
Status: resolved
Blocked by: 02, 03, 04, 23

## Question

What is the test plan for the rework?

- Which layers get test-first unit tests.
- Which layers get integration tests against the real agent SDKs, or fakes of them.
- Which live verify suites (see `scripts/verify/README.md`) need new scenarios for chats, trusted vaults, approvals and phone pairing.
- Which mutation testing tool fits this repo's Vitest setup and the iOS Swift packages.
- What mutation score is the bar, and on which modules. Security-critical ones come first: trusted vault unlock, approval rules, pairing.
- How tests are sequenced inside each build phase.
- The terminal fallback path needs its own tests.
- Apply the rule from Secret references bypass reveal approval: tests for the off-asset secret rule are first in line for mutation testing.
- Inherited from Trusted vault lifecycle: a test for every trust-ending trigger (sign-out, master password change, lost rights, 30 days unused) and for the new lock rules (see `issues/09-trusted-vault-lifecycle.md`, Carried to other tickets).
- Inherited from Approval rules: tests for the tool classes, the per-mode behavior, "This asset in this chat" scope, first answer wins, and no approval by timeout (see `issues/11-approval-rules.md`, Answer).
- Inherited from Chat data and session ownership: tests for encrypted storage, scrubbing, the 30-day screenshot drop, rewind with a hidden branch, session ownership and waiting on single-connection assets, and restart recovery with approvals asked again; note that saved screenshots can contain secrets scrubbing misses (see `issues/12-chat-data-and-session-ownership.md`, Answer).
- Inherited from External agents under the new trust model: tests for the once-per-program approval (unknown programs get nothing, removal from the settings list), a locked vault staying closed to external agents, the single external agent mode, and the removed startup hold; how a program is identified across macOS, Windows and Linux and what happens when it updates or moves is open (see `issues/14-outside-agents-under-the-new-trust-model.md`, Answer).
  - Note (2026-12-02): history. The addendum in External agents (14) replaces per-program approval with one "Allow external agents" switch, off by default, and drops identification. Tests now cover the switch: refused while off with a message saying where to turn it on, allowed while on.
- Inherited from Scheduled chats: tests for the scheduler, catch-up (one late run, no pile-up) and pause behavior (see `issues/15-scheduled-chats.md`, Carried to other tickets).

## Answer

Resolved 2026-12-02. The user's rules: test-first with the `mattpocock-skills:tdd` skill, mutation testing, good tests. Sections marked **Default** were chosen for the user. Change any time.

### Test layers

| Layer | Runs | What goes in it |
|---|---|---|
| Vitest, root `vitest.config.ts` (about 420 test files in `electron/` and `src/`) | every change | All new logic, engines on stand-ins. Main process in `electron/services/<area>/__tests__/` (node environment, as today); UI in `src/`. |
| MCP, `mcp/vitest.config.ts` (plain Node) | every change | Vault parameter on tools, tool classes (`mcp/src/tool-categories.ts`). |
| Server, `appwrite/tests/unit` (`npm run test:server`) | every change | Pairing rows, relay messages, plan gates for pairing and scheduled chats. |
| Live suites, `scripts/verify/` (real app, local Appwrite) | changed area; all for a release | End-to-end paths, below. |
| Real-provider suite (new) | before release, and when a provider updates | Below. |

### Per-phase rule (Default)

- Each phase plan lists its seams and behaviors to test before any code. A list only: the tdd skill forbids writing all tests first. Tests are written one at a time, red then green.
- Test through public seams. Mock only system edges (provider programs, clock, keychain, network). Glossary words in test names. Expected values from the spec.
- A bug fix starts with a failing test.
- The multi-vault refactor (about 210 call sites) first gets characterisation tests pinning today's behavior.
- Done: listed tests, `npx tsc --noEmit` and `npm run build` pass, mutation mark met on changed security parts, the area's live suite passes.

### Mutation plan (Default)

- Desktop tool: StrykerJS with `@stryker-mutator/vitest-runner`. Verified: peer `vitest >=2.0.0` (repo has 4.1.10), v10.1.1 (2026-10-23), `thresholds.break` fails a run below a mark, `--incremental` re-tests changed code, no Browser Mode ([runner](https://stryker-mutator.io/docs/stryker-js/vitest-runner/), [config](https://stryker-mutator.io/docs/stryker-js/configuration/), [incremental](https://stryker-mutator.io/docs/stryker-js/incremental/)). Not verified: a run on this repo, mixed jsdom and node files. It inherits today's native-module mocks. Electron-only code (windows, capture) gets no real signal; live suites cover it.
- Two configs: security parts with break 80, report-only for the rest.
- Security parts: the secret typing rule (first in line), trusted vault unlock and every trust-ending trigger, approval rules (classes, modes, always-ask), pairing and its encryption, external agent approval and identification, chat storage encryption and scrubbing.
  - Note (2026-12-02): "external agent approval and identification" now means the "Allow external agents" switch and the external agent approval mode (addendum in 14).
- Mark: 80 percent. Each surviving mutant is killed by a new test or noted harmless with a reason.
- When: changed security modules before merge (incremental, fast, while context is fresh); full run nightly or before release, to catch drift.
- Install in the build phase from a native arm64 shell, never the agent shell.
- iOS tool: Muter. Verified: v17 (2026-11-25), active, SwiftPM and Swift Testing, macOS 13+ ([repo](https://github.com/muter-mutation-testing/muter)). Not verified: a run on ConduitSync (tools 6.0, Swift 5 mode) or the app's Swift 5.10 target.

### Provider stand-ins (Default)

- Record each provider's stream for scripted chats: Claude SDK messages and `canUseTool` calls; Codex app-server JSON-RPC with `mcpServer/elicitation/request`. Stamp the program version.
- A fake program replays it. Tests: approvals per mode, resume, fork rewind, a process dying mid-approval (asked again after restart), terminal fallback through the external agent gate.
- Refresh: re-record on provider updates; a changed shape fails loudly.
- Real-provider suite: a few chats per provider. Cost: sign in once to Claude Code and Codex on the test Mac; each run uses a little of the user's plan (amount not verified).

### Live suites (Default)

`chats` (send, save, rewind branch, restart shows paused), `trust` (start unlock, close to tray, each trust-ending trigger), `approvals` (modes, no-window prompt, first answer wins, no timeout), `external-agents` (unknown refused, allow once, removal), `pairing` (waits on ticket 13), `scheduled` (catch-up runs once, pause on "needs you").

Note (2026-12-02): history for `external-agents`. After the addendum in External agents (14), that suite covers the "Allow external agents" switch instead: refused while off, with the message; allowed while on; locked vault stays closed; single mode; removed startup hold.

### Hard spots

- Hidden web sessions: test the runtime `setBackgroundThrottling(false)` call and a timeout on every capture (ticket 23). Windows and Linux are unverified; the harness runs only on macOS or Linux, so Windows needs its own path.
- Trust-ending triggers and catch-up: a fake clock (30 days, sleep gaps, exactly one late run).

### iOS

ConduitSync tests (`swift test`, 126 files) plus `ConduitiOSTests` and `ConduitiOSUITests` (`project.yml`). Chats logic goes in packages so Muter reaches it; views stay thin. Pairing keys and the Face ID gate are security parts.

### What the user will see

- Each phase report lists the tests written and the live suites run.
- It shows the mutation score on security parts, plus each harmless survivor and why.
- Before a release: the real-provider result.
