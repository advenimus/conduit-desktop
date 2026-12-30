---
name: verify-pairing
description: Run only the live pairing suite (a stand-in phone talking to the real Conduit host through the real relay service on this computer) against the real Conduit app and a local Appwrite. Use after changing the relay service (relay/), the relay link, pairing, removing remotes, the host side of the remote chat link, approving or rewinding from the phone, host states, phone push, the pairing plan gate or scheduled chats from the phone, or when asked to verify pairing live. Fully isolated; takes about 2 minutes plus the app build.
---

# /verify-pairing: pairing suite

Runs `npm run verify:pairing` (`node scripts/verify/run.mjs pairing`). A real Electron device is the
host; each scenario starts the real relay service (`relay/`, `docs/RELAY.md`) as a Node process on
`127.0.0.1` against the local Appwrite, and a stand-in remote plays the phone. The
harness reference is `scripts/verify/README.md` (section "Pairing plumbing"). Every suite at once is the
`verify` skill.

## What it proves

| Scenario | State | In plain words |
|---|---|---|
| `stand-in-link` | runs | The stand-in remote and the host device's main process pass random bytes both ways through the relay with one user's relay token, unchanged; another user's remote on the same host id hears nothing, its frame never reaches the host, its token does not open the first user's link, and the server gives it no token for that link. |
| `relay-needs-a-relay-token` | runs | The relay refuses no token, a malformed or forged one, or the account's own Appwrite JWT (401), a Free plan (403), a removed or wrong-host link (404), and another link's token (401); a valid one opens. A signed-out session can mint no token. |
| `relay-needs-fresh-tokens` | runs | With links held 8 s on one token, the link that sends no fresh one closes with 4401, the refreshed ones stay; a fresh token minted after a removal closes that link with 4404; a signed-out user can mint no fresh token and their link closes within one hold, and only theirs. |
| `host-reconnects-after-a-drop` | runs | After pairing, the phone opens a session on its link; the relay is stopped and started again at the same address, the host joins it again by itself, the phone opens a new session and is answered, and a frame from the earlier session ends that session. |
| `pair-the-stand-in-remote` | runs | Settings, Remotes, Pair a remote shows a QR code; the stand-in phone scans it off the screen, both sides show the same 6-digit code, both confirm, and the phone gets a fresh link secret; the server row is active and the link keys are on disk only sealed. |
| `pair-two-computers-at-once` | runs | Two computers of one account: the second starts pairing seconds after the first, the relay lets it onto its new pairing at once (no "Couldn't reach Conduit"), and each pairs its own stand-in phone. |
| `qr-code-expires` | runs | With the host's clock moved past five minutes, a phone scanning the code gets no answer, the host says the code expired, and nothing is paired. |
| `replayed-frame-refused` | runs | A first handshake message sent again gets no answer and the code stays; a confirm frame sent again ends the pairing and nothing is kept. |
| `paired-phone-takes-no-device-slot` | runs | With the host's vault open, pairing a phone adds no device to the account's vault leases. |
| `remove-from-the-host` | runs | Settings, Remotes lists the paired phone with when it was paired and last used; Remove there closes the phone's open link with 4404 within seconds (far inside a token's five minutes), joining again gets 404, the server row records the removal, the host leaves the link for good, drops its sealed keys and its list. |
| `remove-from-another-device` | runs | A second computer of the account lists the phone under "On your other computers"; Remove there cuts the phone at once the same way, and the host, told by the relay, checks the server, drops the link and its keys, and its open list updates by itself. |
| `read-a-chat-and-send` | runs | On the Codex stand-in, a chat runs at the host; the phone lists it, reads its message and reply, watches it, sends a message, and gets the new events once each, in order; the host shows the message and its action log names the phone for each request. |
| `start-a-chat-with-mode-and-reach` | runs | The phone is offered the open vault; a new chat on a vault not open, an unknown mode or provider, or one naming a chat to go on from (older phones) is refused and nothing starts; a chat started in Ask limited to the open vault runs at the host with that mode and reach, and Ask becomes the mode used last. |
| `pick-model-effort-mode-and-reach` | runs | New chat on the phone is offered Codex's Default and models and the efforts the desktop offers; a chat started on a picked model and effort runs on them; the phone reads the chat's model button, mode and reach as the desktop shows them, changes its effort, mode and reach (each in the chat, the mode remembered as used last), is told in the desktop's words that a Codex chat keeps its model, and each request is logged under the phone. |
| `phone-chat-named-after-first-message` | runs | With "Name chats automatically" on, a Codex chat the phone starts is named at the host after its first message (as the phone sent it): once the name is saved the host pushes `chats.changed` and the phone's next `chats.list` and `chat.settings` carry it; a name the phone gives (`chat.mark`) to a Claude chat it started while that chat's name is being made wins, and the made name is dropped. |
| `chat-actions-from-the-remote` | runs | The host tells New chat on the phone the modes with their hints, the examples, whether memory is on and which provider cannot start; a chat the phone starts with memory off runs with memory off; the phone reads the chat's header (state, memory tag, title) as the desktop shows it, names and pins it (the host's list shows both), finds it by its words with the desktop's search, archives it (it stops at the host) and continues it with no new message on its Codex thread, a second Continue is refused, and each request is logged under the phone. |
| `waiting-messages-on-the-phone` | runs | On the Claude stand-in, a chat in the host's window waits on a question. The phone watches with `queue` and gets the empty list at once; two messages it sends wait and show in the window; the window removes one, the phone removes one the window added; Send now on the phone stops the reply and sends one alone, the others following. In a second chat the phone's Stop puts the list on hold on both. |
| `older-phone-hears-no-list` | runs | A phone that never says `queue` gets no `chat.queue` push, is refused while a reply runs, and its message to a chat with a held one goes alone and leaves it held. |
| `no-hand-takeover` | runs | Requests to take over, type into or hand back a session (and an `approval.answer`, not a request of the link), are refused as unknown; the session goes on; each refusal is logged under the paired phone and shows in Settings, Agent activity. |
| `approve-from-the-remote` | runs | An outside program's Act call asks at the host (Ask for changes); the phone lists it with its call tag and a 10 minute offer; answers for another id, another call or an unknown offer are refused and it keeps waiting; the bound Once is taken, the call runs, the phone hears its list changed; the action log has each answer under the phone (the taken one "Allowed once") and the call itself as allowed once. |
| `first-answer-wins` | runs | Deny at the host first: the phone's answer and fetch get "Already answered" and the Deny stands. Deny with a note on the phone first: the host's answer is refused as already answered and the agent gets the phone's note. |
| `reveal-goes-to-the-agent` | runs | A credential reveal shows on the phone as always-ask with a 2 minute offer; Once without `verified` is refused (`not_verified`); fetched again with `question.get` (same call, fresh offer) and allowed with `verified: biometry`, the value goes to the agent and no message the phone got holds it. |
| `rewind-from-the-remote` | runs | On the Codex stand-in, the phone sends a chat's second message, asks what rewinding to before it changes (the desktop's confirm step: its text, one message, nothing that stays done, no session) and rewinds; the same rewind sent again is not done twice; the phone hears the marker, the host's chat has one rewind marker, the next message from the phone is answered on a fork of the thread, and both requests are logged under the phone. |
| `session-pictures-only-of-the-chat` | runs | With a local shell the user opened and one an outside program opened at the host, the chat lists no session, watching either (or one that is not there) is refused `not_found`, no session picture reaches the phone, another chat id has none, and asking for a picture the chat does not hold is refused; each refusal is logged under the phone. |
| `host-needs-unlock-after-restart` | runs | With a trusted vault and a paired phone, the host needs no unlock; after a restart with the start unlock skipped, `host.info` and `host.summary` say it needs an unlock and name the vault, a new chat from the phone is refused with `needs_unlock`, and the chats still list; unlocking at the host sends `host.changed` and it needs no unlock. |
| `host-off-shows-last-seen` | runs | The host quits: the phone on the link hears `peer` `down` with the time the relay last saw it, and a phone joining later hears the same, from the relay's memory. |
| `always-ask-needs-pairing-again` | runs | A remote paired without an approval key must pair again to allow an always-ask question; its Deny and normal answers still work. |
| `notification-lookup-beside-the-app` | runs | A notification's lookup joins with the pairing's credential, reads only the question, and never replaces the phone app's session. |
| `host-pushes-through-the-server` | runs | With the user at the host (idle 0), a question asked and answered there pushes nothing; after three idle minutes a question is pushed and its answer follows even back at the host; a question the host holds while the user is there (it says so in its log) is not pushed until the screen locks. The server's count of push requests, started afresh before each step, proves each; with APNs set up, a token Apple refuses is dropped. |
| `free-plan-cannot-pair` | runs | On Free, Pair a remote fails with "Pairing a phone is part of Pro and Team." and no link, price or buy wording; no pairing row and no link keys. |
| `lapsed-plan-stops-and-resumes` | runs | With links held 4 s on one token, setting the account to Free closes the phone's open link with 4403 at its next fresh token, a new connect gets 403 and the host leaves the relay; the pairing row and the host's link keys stay. Back on Pro the host joins again by itself and the same pairing reaches its chats. |
| `scheduled-chats-from-the-remote` | runs | A scheduled chat set up at the host is listed on the phone with its setup and next run; the phone pauses it (the host shows it paused and the phone hears the change), resumes it, and runs it now: one run for a request sent twice, a chat of that scheduled chat in its own mode on the Claude stand-in; creating, changing and deleting are refused and the host keeps it unchanged; every request is logged under the phone. |
| `full-auto-lock-from-the-remote` | runs | On a host that never allowed Full auto the phone is offered the other two modes, for a new chat and the open one; picking Full auto is refused with where to allow it, the phone has no request that allows it, and a new chat asked for in Full auto runs in Ask for changes. Allowed at the host through the warning, the phone picks it. Locked again, the phone hears the open chat move to Ask for changes and is refused at once. |

A pending scenario never runs, shows `PENDING` with its reason, and never counts as a pass. The change
that builds the behaviour replaces its `pending` with a `run`. With `--strict` a pending scenario fails
the run.

## The stand-ins

The relay is the real service. The stand-in phone speaks the real pairing protocol (`docs/PAIRING.md`)
on the app's own modules. For the relay-only scenarios a host probe opens the link from the device's
main process and pairing rows are written as the service. The chat scenarios pair the stand-in phone
in the app and then use its link to the app's own chat link (`docs/REMOTE_LINK.md`), with chats on the
provider stand-ins. Nothing leaves this computer.

## Prerequisites (the harness checks or fixes these itself)

- macOS or Linux, Node 20+, `mcp/` dependencies installed.
- The local Appwrite stack at localhost:8085 (OrbStack); the harness starts it and deploys `appwrite/`
  when it changed. Test users and their pairing rows are deleted at cleanup.
- Isolation as in every suite. Devices are `pa1` and up.

## Run it

```bash
npm run verify:pairing
node scripts/verify/run.mjs pairing --only relay-needs-a-relay-token
node scripts/verify/run.mjs pairing --strict               # pending scenarios fail
```

Exit code 0 means all runnable scenarios passed including cleanup, 1 a failure, 2 bad arguments.

## How long

About 100 s plus the app build: `stand-in-link` about 5 s, `relay-needs-a-relay-token` about 3 s,
`relay-needs-fresh-tokens` about 20 s (it waits out two 8 s holds), each
pairing or chat scenario 5 to 15 s.

## When something fails

1. Read the scenario's `steps`, `error`, `logs/<device>.main.log` and `shots/`. Decide: app bug,
   harness bug or environment.
2. Re-run only it: `node scripts/verify/run.mjs pairing --only <scenario>`.
3. Fix the root cause and add a unit test where the code allows (`relay/src/__tests__/` covers the
   relay, `scripts/__tests__/verify-pairing-relay.test.ts` the stand-in remote). The relay's log is
   `logs/relay-<port>.log`.
4. Never make it pass by weakening an assertion, skipping a scenario, marking a runnable scenario
   pending, or raising a timeout without a measured reason.

## Cleanup and safety

The same as every suite: devices quit, each relay process stops, test users go, `/tmp/cv-<id>/` removed. Only the
local stack; never production Appwrite; never the user's dev profile or running dev app.

## Report back

One line with the result and time, then passed / total and pending, then each failure with its root
cause, and the run folder. Quote the `RESULT:` line as printed.
