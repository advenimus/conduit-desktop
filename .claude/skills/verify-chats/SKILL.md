---
name: verify-chats
description: Run only the live chats suite (native Claude and Codex chats, always on the provider stand-ins, never the real Claude Code or Codex) against the real Conduit app. Use after changing chats, the Claude or Codex engines, the provider install and sign-in checks, chat saving, restart recovery, rewind, locking a vault a chat uses, or the provider stand-ins, or when asked to verify chats live. Fully isolated; takes under 15 seconds.
---

# /verify-chats: chats suite

Runs `npm run verify:chats` (`node scripts/verify/run.mjs chats`). Real Electron devices run with the
provider stand-ins (`docs/PROVIDER_STAND_INS.md`): fake `claude` and `codex` programs that replay
recordings, so no scenario needs a provider sign-in or uses anyone's plan. The harness reference is
`scripts/verify/README.md` (sections "Provider stand-ins" and "Chat scenarios"). Every suite at once
is the `verify` skill.

## What it proves

| Scenario | State | In plain words |
|---|---|---|
| `provider-check-on-stand-ins` | runs | The app's own check for Claude and Codex starts both from the PATH; each start reaches a stand-in and is recorded, and neither stand-in sees anything unexpected. |
| `refuses-device-without-stand-ins` | runs | A chat scenario cannot start a device without the stand-ins env, or with a hand-made one; nothing starts. |
| `send-and-reply` | runs | Two messages in the Chat tab (the first tab) each get their reply, in order, from one Claude process started with only Conduit's tools; the chat shows the sign-in method. |
| `tool-call-asks` | pending | A Claude chat's tool call asks the user, and the answer is applied. |
| `model-per-chat` | runs | The model button of a new chat lists both providers; a Claude chat changes model mid-chat in the same process; a Codex model from its menu starts a new Codex chat on that model that carries a summary. |
| `new-chat-defaults` | runs | The model and effort set under Settings, AI, New chats survive a quit and restart; a new chat shows them and Claude Code starts on them. |
| `saved-across-restart` | runs | Send, quit and reopen: the chat is back in the Chat tab with every message in order, read with no password; on disk it is one encrypted chat file and its sealed key, with no word of the chat in the clear. |
| `two-chats-at-once` | runs | A Codex chat's reply (held by its stand-in) keeps running while the user opens a Claude chat from the chat list; the reply finishes out of sight, switching back shows it whole, the Claude chat keeps its one process, and the list pins a chat and finds it by a word in it. |
| `restart-shows-paused` | pending | After a restart a running chat shows as paused with a note; nothing resumes until Continue. |
| `codex-reply` | runs | A Codex chat started in the Chat tab replies in parts into the same pane as a Claude reply, on one app-server with Conduit's settings and tools and the user's own `conduit` server off. |
| `codex-saved-across-restart` | pending | A Codex chat survives quit and reopen on the same conversation. |
| `rewind-branch` | runs | Rewind on the second of three messages: the confirm step says what goes back and what stays done, the old text is back in the box, a marker keeps the hidden part, the next reply comes from a fork of the session (the agent remembers only APPLE), and switching back resumes the original session. The saved chat keeps both marker lines. |
| `codex-rewind-branch` | runs | Rewind in a Codex chat on the same screens: the next reply comes from a fork of the Codex thread made at the turn before the message (full settings sent again), and switching back resumes the original thread. The saved chat names each thread after its marker. |
| `lock-vault-in-use` | runs | Two vaults open, a chat limited to Work waits on a question about Work. Locking Work from the Vaults panel warns and names the chat (Cancel keeps it open); going ahead pauses the chat, takes the question down and stops its Claude process, and the chat offers Unlock. Unlocking from the chat offers Continue, which tells the agent the vault was locked; the agent asks again and the call runs. |

The chat checks of the `approvals` and `external-agents` suites (`verify-agents`) follow the same rule.

A pending scenario never runs, shows `PENDING` with its reason, and never counts as a pass. The change
that builds the behaviour replaces its `pending` with a `run`. With `--strict` a pending scenario
fails the run.

## The stand-ins rule

Every scenario's run is wrapped in `onProviderStandIns` (`scripts/verify/lib/chat-guard.mjs`). A
device must be launched with `env: standIns.env` from `ctx.providerStandIns(...)` in the same
scenario, or the scenario fails before the device starts; after launch the guard checks in the
device's main process that the provider switch is on. Never launch a chat device another way, and
never take the wrapper off a chat scenario.

## Prerequisites (the harness checks or fixes these itself)

- macOS or Linux, Node 20+, `mcp/` dependencies installed. The build phase compiles `mcp/` each run.
- The runnable scenarios run without the backend (`needsBackend: false`). Scenarios that later need it
  use the local stack at localhost:8085.
- Isolation as in every suite. Devices are `ch1` and up; new scenarios keep the `ch` prefix.

## Run it

```bash
npm run verify:chats
node scripts/verify/run.mjs chats --only provider-check-on-stand-ins   # one scenario
node scripts/verify/run.mjs chats --strict                             # pending scenarios fail
```

Exit code 0 means all runnable scenarios passed including cleanup, 1 a failure, 2 bad arguments.

## How long

About 11 s with setup: build and Vite about 7 s, `provider-check-on-stand-ins` about 4 s.

## When something fails

1. Read the failing scenario's `steps`, `error`, `logs/<device>.main.log` and `shots/`, and the
   stand-ins' `state().diverged` where a check prints it. Decide: app bug, harness bug, a provider
   change the recordings show, or environment.
2. Re-run only it: `node scripts/verify/run.mjs chats --only <scenario>`.
3. Fix the root cause and add a unit test where the code allows.
4. Never make it pass by weakening an assertion, skipping a scenario, marking a runnable scenario
   pending, or raising a timeout without a measured reason.

## Cleanup and safety

The same as every suite: devices quit, `/tmp/cv-<id>/` (with the stand-ins folder) removed, any
process still mentioning the run killed and reported. Never the real Claude Code or Codex, never the
user's `~/.claude`, `~/.codex` or `~/.claude.json`, only the local stack.

## Report back

One line with the result and time, then passed / total and pending, then each failure with its root
cause, and the run folder. Quote the `RESULT:` line as printed.
