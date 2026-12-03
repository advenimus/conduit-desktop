---
name: verify-scheduled
description: Run only the live scheduled suite (scheduled chats on a timer, always on the provider stand-ins and with a movable main-process clock, never the real Claude Code or Codex) against the real Conduit app. Use after changing scheduled chats, their scheduler, missed-run catch-up, the always-ask rule for creating or changing a schedule, the scheduled chat plan gate, or the movable clock, or when asked to verify scheduled chats live. Fully isolated; takes about a minute.
---

# /verify-scheduled: scheduled suite

Runs `npm run verify:scheduled` (`node scripts/verify/run.mjs scheduled`). Real Electron devices run
with the provider stand-ins (`docs/PROVIDER_STAND_INS.md`), so no scenario needs a provider sign-in or
uses anyone's plan, and with the trust suite's movable clock (`CV_CLOCK`), so a scenario can move the
main process a day, a week or a month on. The harness reference is `scripts/verify/README.md`
(sections "Scheduled chat plumbing", "Trust plumbing" and "Chat scenarios"). Every suite at once is
the `verify` skill.

## What it proves

| Scenario | State | In plain words |
|---|---|---|
| `moved-clock-chat-replies` | runs | A stand-in chat device launched a day ahead reads the moved time in its main process; a chat replies and the chat list dates it a day ahead; an 8 hour sleep reports suspend then resume, and the same chat replies again. |
| `refuses-device-without-stand-ins` | runs | A scheduled chat scenario cannot start a device without the stand-ins env, even with a moved clock; nothing starts. |
| `run-fires-on-time` | runs | A daily scheduled chat made in the app starts one run once its time passes, shown as a normal chat marked as a scheduled run. |
| `run-pauses-on-needs-you` | runs | A run that needs the user pauses with "needs you", tells the desktop, still waits a day later while the next run waits for it, then the waiting run starts once. |
| `always-ask-in-run-waits` | runs | In a Full auto run Looks and changes run; an always-ask action waits a day for the user. |
| `runs-with-window-closed` | runs | A run starts with the window closed to the tray, and the tray shows when it needs you. |
| `catch-up-once-after-sleep` | runs | A sleep over three run times gives exactly one run, for the newest, marked late: a "Ran late" note in the run and in its chat list row. |
| `catch-up-once-after-restart` | runs | The app off over three run times gives exactly one late run once it runs again and its vault opens. |
| `waits-on-unlock` | runs | After a restart where the start unlock was skipped and the window closed to the tray, a due run waits and one desktop notification says it waits for an unlock; once unlocked it runs once, late, and the notification goes away. |
| `agent-change-always-asks` | runs | In Full auto a terminal chat lists scheduled chats with no question, but creating, pausing, resuming, changing and deleting one each ask with Allow once or Deny only, showing what it does, when, its vaults and its mode; Deny changes nothing. |
| `user-creates-without-question` | runs | The user creates, changes and pauses a scheduled chat in the app with no question. |
| `free-plan-no-runs` | pending | On Free scheduled runs are refused; on Pro and Team they run. |
| `plan-ends-runs-stop-kept` | pending | When the plan ends runs stop and schedules stay; on renewal they run again. |

Scheduled chats seen and run from a phone are pending in the `pairing` suite (`verify-pairing`).

A pending scenario never runs, shows `PENDING` with its reason, and never counts as a pass. The change
that builds the behaviour replaces its `pending` with a `run`. With `--strict` a pending scenario
fails the run.

## The stand-ins rule and the clock

Every scenario's run is wrapped in `onProviderStandIns` (`scripts/verify/lib/chat-guard.mjs`): a
device must be launched with `env: standIns.env` from `ctx.providerStandIns(...)` in the same
scenario. Never take the wrapper off. `launchScheduledDevice` adds `CV_CLOCK` to that env.

Only the main process's `Date` moves, and timers never fire early. A scenario moves the clock
(`advanceClock`, `sleepGap`) and then makes the scheduler check: the `resume` that `sleepGap` emits,
or the check the scheduler offers. Never wait real hours.

## Prerequisites (the harness checks or fixes these itself)

- macOS or Linux, Node 20+, `mcp/` dependencies installed. The build phase compiles `mcp/` each run.
- The runnable scenarios run without the backend (`needsBackend: false`). The plan gate scenarios
  will need the local stack at localhost:8085.
- Isolation as in every suite. Devices are `sc1` and up; new scenarios keep the `sc` prefix.

## Run it

```bash
npm run verify:scheduled
node scripts/verify/run.mjs scheduled --only moved-clock-chat-replies   # one scenario
node scripts/verify/run.mjs scheduled --strict                          # pending scenarios fail
```

Exit code 0 means all runnable scenarios passed including cleanup, 1 a failure, 2 bad arguments.

## How long

About 17 s with setup: build and Vite about 8 s, `moved-clock-chat-replies` about 9 s.

## When something fails

1. Read the failing scenario's `steps`, `error`, `logs/<device>.main.log` and `shots/`, and the
   stand-ins' `state().diverged`. Decide: app bug, harness bug, or environment.
2. Re-run only it: `node scripts/verify/run.mjs scheduled --only <scenario>`.
3. Fix the root cause and add a unit test (with a fake clock) where the code allows.
4. Never make it pass by weakening an assertion, skipping a scenario, marking a runnable scenario
   pending, or raising a timeout without a measured reason.

## Cleanup and safety

The same as every suite: devices quit, `/tmp/cv-<id>/` removed, any process still mentioning the run
killed and reported. Never the real Claude Code or Codex, never the user's `~/.claude`, `~/.codex` or
`~/.claude.json`, only the local stack.

## Report back

One line with the result and time, then passed / total and pending, then each failure with its root
cause, and the run folder. Quote the `RESULT:` line as printed.
