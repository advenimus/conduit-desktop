---
name: verify-chats
description: Run only the live chats suite (native Claude and Codex chats, always on the provider stand-ins, never the real Claude Code or Codex) against the real Conduit app. Use after changing chats, the Claude or Codex engines, the provider install and sign-in checks, chat saving, restart recovery, rewind, locking a vault a chat uses, waiting messages, Stop and Send now, or the provider stand-ins, or when asked to verify chats live. Fully isolated; takes about 5 minutes.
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
| `tool-call-asks` | runs | A Claude chat's tool call asks the user in the chat, and the answer is applied. |
| `model-per-chat` | runs | The model button of a new chat lists both providers; a Claude chat changes model mid-chat in the same process; a started chat keeps its provider (no other provider in its menu, no Continue in); a new Codex chat starts on the model picked, lists Codex's models and changes model with its next turn; each change shows a note. |
| `new-chat-defaults` | runs | The model and effort set under Settings, AI, New chats survive a quit and restart; a new chat shows them and Claude Code starts on them. |
| `saved-across-restart` | runs | Send, quit and reopen: the chat is back in the Chat tab with every message in order, read with no password; on disk it is one encrypted chat file and its sealed key, with no word of the chat in the clear. |
| `two-chats-at-once` | runs | A Codex chat's reply (held by its stand-in) keeps running while the user opens a Claude chat from the chat list; the reply finishes out of sight, switching back shows it whole, the Claude chat keeps its one process, and the list pins a chat and finds it by a word in it. |
| `restart-shows-paused` | runs | After a restart a chat that was running shows as paused with a note; nothing resumes until Continue. |
| `codex-reply` | runs | A Codex chat started in the Chat tab replies in parts into the same pane as a Claude reply, on one app-server with Conduit's settings and tools and the user's own `conduit` server off. |
| `codex-saved-across-restart` | runs | A Codex chat survives quit and reopen, and Continue carries it on on the same conversation. |
| `rewind-branch` | runs | Rewind on the second of three messages: the confirm step says what goes back and what stays done, the old text is back in the box, a marker keeps the hidden part, the next reply comes from a fork of the session (the agent remembers only APPLE), and switching back resumes the original session. The saved chat keeps both marker lines. |
| `codex-rewind-branch` | runs | Rewind in a Codex chat on the same screens: the next reply comes from a fork of the Codex thread made at the turn before the message (full settings sent again), and switching back resumes the original thread. The saved chat names each thread after its marker. |
| `lock-vault-in-use` | runs | Two vaults open, a chat limited to Work waits on a question about Work. Locking Work from the Vaults panel warns and names the chat (Cancel keeps it open); going ahead pauses the chat, takes the question down and stops its Claude process, and the chat offers Unlock. Unlocking from the chat offers Continue, which tells the agent the vault was locked; the agent asks again and the call runs. |
| `claude-signed-out` | runs | A Claude Code that is not signed in is named in the empty chat before anything is sent, with Send off and a terminal to sign in; Codex, which is signed in, shows no warning. |
| `effort-per-chat` | runs | A chat picks its effort before the first message and changes it between replies, for Claude and Codex, and a saved chat shows its last effort. |
| `screenshots-in-settings` | runs | Settings, AI says saved screenshots are kept encrypted for 30 days and can show secrets, and offers "Delete screenshots now". |
| `vault-reach` | runs | A chat limited to one of two open vaults is asked about that vault only and refused the other; its header chips show and change its reach. |
| `lock-all-vaults-in-use` | runs | File > Lock All Vaults warns once naming the chats it pauses, then locks every vault and stays in the app with locked rows; Quit asks with the tray words. |
| `header-fits-narrow-pane` | runs | The chat header and the message box keep every control inside the pane at any width, the box wrapping its controls when it is narrow. |
| `reply-wraps-in-pane` | runs | A Claude reply (`wide-reply`) with a wide table, nested lists, long inline code, a long link and a long command in a code block wraps inside the chat at 340 to 1000px: the chat never scrolls sideways, and only the table and the code block scroll, each in its own box. |
| `list-dialog-survives-resize` | runs | A dialog opened from the chat list and its typed text survive the window crossing the width where the side panes fold into one rail. |
| `window-never-slides` | runs | With a chat open beside a live session, a box that outgrows the shell does not make the window scroll by wheel, script or focus. |
| `agent-session-stays-in-chat` | runs | A session an outside agent opens gets a tab and a place in the Outside agents group of the Chats list, and the open tab stays the chat, or the session the user is in. |
| `chat-sessions-in-chat-tab` | runs | A session a chat's own agent opens is a sub-tab of the Chat tab with a row under its chat, shown beside the chat or one at a time when narrow; Pop out makes it a pane tab and Back to chat puts it back. |
| `thinking-inline` | runs | A Codex chat (`codex-thinking`) and a Claude chat (`thinking-text`) each start their reply with a folded Thinking row that opens to the thinking text, Markdown read; the reply text is the reply alone; after a restart the saved Claude chat holds the thinking text whole and shows the same row. |
| `chats-named-after-first-message` | runs | With "Name chats automatically" on (the other scenarios run with it off), a Claude chat's reply comes while its name is still being made (held by the stand-in); the row and header then reveal the stand-in's name once (photographed at four points); a rename made while the second chat's name is being made wins and the made name is dropped; a Codex chat is named on a `codex app-server` of its own under a permission profile that denies every path, on one ephemeral thread on gpt-6-luna at low effort; after a restart the names stay and no chat is named again. |
| `stays-fast-and-in-place` | runs | Beside a reply 200 tool calls long, the user allows a question in the chat and the agent prints 400 lines into a shell out of sight, one never shown, one that gave up its place on the graphics card and one that lost the card on screen, while the reply streams and the user types and scrolls: the window is never at work for more than 100 ms at a time. The chat then stays put 3px above its end and after a slow scroll of 1px at a time, keeps its place hidden and shown again, ends a jump at the latest words, stays at its end when a shell beside it makes it narrower and follows the reply again once the user answers a question they jumped to. Opened again after a new chat, it draws at most 60 blocks at its end, the window at work for no more than 100 ms at a time (the middle of three switches); one flick to the very top and then the wheel, while words arrive, reach the first message with older messages coming above and no row jumping, and a tool row the user opened stays open when the reply ends. |
| `waiting-read-mid-reply` | runs | Two messages sent with Enter while Claude waits on a question stand in the list over the message box; after Allow once Claude reads both, as one message, in the same reply, which ends once. The chat shows them between the step and the answer. |
| `codex-waiting-read-mid-reply` | runs | The same in a Codex chat: one `turn/steer` after the tool call. |
| `stop-holds-waiting` | runs | Stop while one message is "Being sent" and another waits: both are on hold, the agent gets neither, and the next message takes them along, in order, in the same Claude process. |
| `codex-stop-holds-waiting` | runs | The same in a Codex chat. |
| `send-now` | runs | Send now on the last of three stops the reply and sends it alone; the other two stay waiting meanwhile and go together once its reply ended. |
| `codex-send-now` | runs | The same in a Codex chat. |
| `change-waiting` | runs | Edit puts a message ahead of what was typed, Up brings back the newest, Remove drops one, the 21st is refused with its text back in the box, and Cmd or Ctrl+Enter stops the reply and sends what was typed by itself. |
| `waiting-kept-after-quit` | runs | After a quit the messages are there on hold and no process starts; Continue leaves them on hold; deleting the chat deletes their file. |
| `waiting-kept-after-kill` | runs | Conduit is killed (SIGKILL) with a message handed over: it comes back saying "May already have been read", nothing starts, and its own Send now sends it once while the other stays on hold. |
| `maybe-read-stays-behind` | runs | After the same kill a new message takes the plain held message along; the one that may have been read stays on the list with all its buttons, and the agent does not get it. |
| `lock-holds-waiting` | runs | Locking a vault the chat uses pauses the chat and puts its messages on hold; unlocking and Continue send none of them. |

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

About 5 minutes with setup (about 8 s of build and Vite, then 39 scenarios of a few seconds each).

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
