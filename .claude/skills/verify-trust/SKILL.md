---
name: verify-trust
description: Run only the live trust suite (closing the window to the tray and opening it again from the tray menu, restarting the app, and moving the app's clock for time-based rules such as 30 days unused and sleep gaps) against the real Conduit app. Use after changing trusted vaults, granting or removing trust, start unlock, the trust-ending triggers, what locks on window close or screen lock, the tray, running with no window, or how web pages with an untrusted certificate are answered, or when asked to verify trust live. Fully isolated; takes about 4 minutes.
---

# /verify-trust: trust suite

Runs `npm run verify:trust` (`node scripts/verify/run.mjs trust`). Real Electron devices unlock a
vault; the harness closes the window to the tray and opens it from the tray menu, quits and starts the
app again, and moves the main process's clock. The harness reference is `scripts/verify/README.md`
(section "Trust plumbing"). Every suite at once is the `verify` skill.

## What it proves

| Scenario | State | In plain words |
|---|---|---|
| `close-to-tray` | runs | Closing the window keeps the app running; an untrusted vault locks (today's rule) and an outside program is told it is locked; the tray menu's Show Conduit opens the window again, and unlocking lets the program in again. |
| `restart` | runs | Quit and start again gives a new app process; the vault is locked, opens with its password, and its data is kept. A device launched without the clock flag keeps the real clock. |
| `move-the-clock` | runs | The main process's clock moves 30 days; an 8 hour sleep reports suspend, then resume 8 hours later; a restart keeps the moved time; the harness's own clock never moves. |
| `grant-and-remove` | runs | Trust needs the master password and a warning, shows its badge, and goes with one click. |
| `team-vault-needs-admin` | runs | A team admin and a member on two devices. While the admin has not allowed agent trust, the member's team vault has no trust link, a grant is refused, and the server refuses the member's change and any direct row update; once the admin turns Agent trust on in Settings, Team, the member trusts the vault with the warning and no password, and the team audit log shows the switch and the grant. Needs the local Appwrite. |
| `start-unlock-after-restart` | runs | After a restart one prompt lists the trusted vaults and no untrusted one; one Touch ID (answered by the harness, never the OS) opens the two set up for it, the third opens with its password; at the next start Not now opens nothing and an agent is told the vaults are locked. |
| `ends-on-sign-out` | runs | Signing out ends trust for every vault on this computer, the locked one too; each record named the signed-in account. Needs the local Appwrite. |
| `ends-on-password-change` | runs | A change on A ends A's trust at once (the vault stays open); B ends its trust as soon as sync learns of the change, with no one asking. Needs the local Appwrite. |
| `ends-on-lost-rights` | runs | Releasing a vault ends its trust; another account's vault ends trust when the grace ends. Needs the local Appwrite. |
| `ends-on-leaving-team` | runs | A trusted team vault stays open with the window closed and a fresh read keeps its trust; when the server removes the member from the team, the member's next read of the team rows no longer lists the vault, so its trust ends and it locks. Needs the local Appwrite. |
| `owner-keeps-vaults-when-team-ends` | runs | A colleague makes two team vaults and shares one with the team's owner; the team then ends with the website's own calls. After a restart the owner still has the shared vault, as its admin, opens it from the vault menu, reads a saved password and saves a change to the server, but cannot open the other vault; the colleague is listed neither, cannot open them and gets none of their rows from the server. With a new plan on the team the vault is still there, opens and holds the change. Needs the local Appwrite. |
| `ends-after-30-days-unused` | runs | 29 days unused keep trust; an agent's tool call starts the 30 days again; 30 days unused end it, the badge says Not trusted and the vault stays open with the window showing. |
| `sleep-gap-counted` | runs | An 8 hour sleep keeps trust; waking after 30 days asleep ends it with no one asking. |
| `close-to-tray-keeps-trusted-open` | runs | Closing the window keeps a trusted vault open for agents and locks an untrusted one; the window reopens with no unlock. |
| `screen-lock-keeps-trusted-open` | runs | With the idle lock on, the screen lock and idle time lock the untrusted vault and keep the trusted one open. |
| `chats-run-with-window-closed` | runs | Chats keep running with the window closed. |
| `admin-blocks-trust-ends` | runs | A trusted team vault stays open with the window closed; when the team admin turns Agent trust off, the member's trust ends, the badge goes, and the vault locks the next time the window closes. Needs the local Appwrite. |
| `web-session-window-closed` | runs | A web page the user opened keeps running, and is read and screenshotted, with the window closed to the tray; reopening shows the same page live. |
| `agent-web-session-window-closed` | runs | An outside agent lists, reads and screenshots a web session opened from a trusted vault's web entry with the window closed to the tray: the vault stays open, the page waits in the hidden session host at full speed, and reopening shows the same page live. |
| `web-pages-run-no-xslt` | runs | No web page runs XSLT in the app's own browser, from a script, a stylesheet instruction or a public alert document, alone or in a frame from another site. |
| `untrusted-certificate-site` | runs | Four sites whose entries ignore certificate errors load with no warning; four others show the certificate warning, never covered by the page (also after a visit to another tab and a move to another pane), and are on screen after Proceed anyway. Going from a warned site to a second one with another certificate shows the second one's warning, and Proceed anyway loads it; a page that loads a file from a site with an untrusted certificate stays on screen with no warning. Each time Electron tells the app the exact address of the site; a wrong one means the certificate was answered too early, which can crash the app. |

A pending scenario never runs, shows `PENDING` with its reason, and never counts as a pass. The change
that builds the behaviour replaces its `pending` with a `run`. With `--strict` a pending scenario
fails the run. Windows and Linux runs of this suite come with their own change; today it runs on macOS
and Linux like every suite.

## The clock

A device launched with `launchTrustDevice` (environment `CV_CLOCK=<offset ms>`) gets a movable clock in
its main process; the launcher installs it before the app loads. Only `Date` moves. Timers do not fire
early, and the renderer, the MCP server, file times and the backend keep the real time, so a rule that
checks time on a timer sees a move at its next check. The movable clock lives only in the launcher app
the harness writes under `/tmp/cv-<id>/`, so it can never be in a packaged build.

## Prerequisites (the harness checks or fixes these itself)

- macOS or Linux, Node 20+, `openssl` on the PATH (for the untrusted certificate), `mcp/` dependencies installed. The build phase compiles `mcp/` each run.
- Most scenarios run in local mode (`needsBackend: false`). The sign-out, password change and lost
  rights scenarios sign in and use the local stack at localhost:8085; `--only` the others to run
  without Docker.
- Isolation as in every suite: own Vite, own HOME, app data and MCP socket per device,
  `--use-mock-keychain`. Devices are `tr1` and up; new scenarios keep the `tr` prefix and name
  their cloud folders the same way.

## Run it

```bash
npm run verify:trust
node scripts/verify/run.mjs trust --only close-to-tray   # one scenario
node scripts/verify/run.mjs trust --strict               # pending scenarios fail
```

Exit code 0 means all runnable scenarios passed including cleanup, 1 a failure, 2 bad arguments.

## How long

About 4 minutes with setup (build and Vite about 9 s); the trust-ending scenarios that need the local Appwrite take the longest.

## When something fails

1. Read the failing scenario's `steps`, `error`, `logs/<device>.main.log` and `shots/`. Decide: app
   bug, harness bug or environment.
2. Re-run only it: `node scripts/verify/run.mjs trust --only <scenario>`.
3. Fix the root cause and add a unit test where the code allows.
4. Never make it pass by weakening an assertion, skipping a scenario, marking a runnable scenario
   pending, or raising a timeout without a measured reason.

## Cleanup and safety

The same as every suite: devices quit, `/tmp/cv-<id>/` removed, any process still mentioning the run
killed and reported. Only the local stack; never production Appwrite; never the user's dev profile,
running dev app, port 1420 or `~/.claude.json`.

## Report back

One line with the result and time, then passed / total and pending, then each failure with its root
cause, and the run folder. Quote the `RESULT:` line as printed.
