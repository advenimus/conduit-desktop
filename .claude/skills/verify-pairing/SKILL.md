---
name: verify-pairing
description: Run only the live pairing suite (a stand-in phone talking to the real Conduit host through a relay on this computer) against the real Conduit app. Use after changing the relay link, pairing, removing remotes, the host side of the remote chat link, approving or rewinding from the phone, host states, phone push, the pairing plan gate or scheduled chats from the phone, or when asked to verify pairing live. Fully isolated; takes under 30 seconds.
---

# /verify-pairing: pairing suite

Runs `npm run verify:pairing` (`node scripts/verify/run.mjs pairing`). A real Electron device is the
host; the harness starts a stand-in relay on `127.0.0.1` and a stand-in remote that plays the phone. The
harness reference is `scripts/verify/README.md` (section "Pairing plumbing"). Every suite at once is the
`verify` skill.

## What it proves

| Scenario | State | In plain words |
|---|---|---|
| `stand-in-link` | runs | The stand-in remote and the host device's main process pass random bytes both ways through the stand-in relay, unchanged; a remote of another account hears nothing, and its frame never reaches the host. |
| `relay-needs-a-session` | pending | The relay refuses a link with no valid signed-in session. |
| `relay-rechecks-an-expired-session` | pending | An expired session is checked again and the link dropped if it is no longer valid. |
| `host-reconnects-after-a-drop` | pending | The host link comes back by itself after a drop. |
| `pair-the-stand-in-remote` | pending | QR code, the same short code on both sides, fresh link keys. |
| `qr-code-expires` | pending | An old QR code no longer pairs. |
| `replayed-frame-refused` | pending | A frame sent again is refused. |
| `paired-phone-takes-no-device-slot` | pending | A paired phone uses no device slot. |
| `remove-from-the-host` | pending | Removing at the host cuts access at once. |
| `remove-from-another-device` | pending | Removing from another signed-in device cuts access at once. |
| `read-a-chat-and-send` | pending | The remote reads a chat and sends a message. |
| `start-a-chat-with-mode-and-reach` | pending | The remote starts a chat with an approval mode and vault reach. |
| `no-hand-takeover` | pending | The remote can never take over a session by hand. |
| `approve-from-the-remote` | pending | An approval bound to its id, the exact call and an expiry, re-checked by the host. |
| `first-answer-wins` | pending | Remote and host both answer: the first wins. |
| `reveal-goes-to-the-agent` | pending | A reveal approved on the remote goes to the agent, never to the remote. |
| `rewind-from-the-remote` | pending | A remote rewind works like one at the host. |
| `host-needs-unlock-after-restart` | pending | After a restart the host says it needs an unlock. |
| `host-off-shows-last-seen` | pending | A host that is off shows only its name and last seen. |
| `push-says-nothing-about-the-work` | pending | Only the three fixed push messages, naming nothing. |
| `free-plan-cannot-pair` | pending | Pairing is refused on Free. |
| `lapsed-plan-stops-and-resumes` | pending | A lapsed plan stops pairings, renewal brings them back. |
| `scheduled-chats-from-the-remote` | pending | List, pause, resume, run now; no creating or changing. |

A pending scenario never runs, shows `PENDING` with its reason, and never counts as a pass. The change
that builds the behaviour replaces its `pending` with a `run`. With `--strict` a pending scenario fails
the run.

## The stand-ins

The relay, the remote and the host probe are placeholders. The relay trusts the account a client names
and only routes opaque frames; the remote only sends and receives bytes; the host probe opens the link
from the device's main process because the app has no host link yet. The changes that build the relay
service, pairing and the host side of the remote link replace them or teach them the real protocol.
Nothing leaves this computer.

## Prerequisites (the harness checks or fixes these itself)

- macOS or Linux, Node 20+, `mcp/` dependencies installed.
- The runnable scenario runs before sign-in (`needsBackend: false`), so Docker is not needed. Later
  scenarios that need an account use the local stack at localhost:8085.
- Isolation as in every suite. Devices are `pa1` and up.

## Run it

```bash
npm run verify:pairing
node scripts/verify/run.mjs pairing --only stand-in-link
node scripts/verify/run.mjs pairing --strict               # pending scenarios fail
```

Exit code 0 means all runnable scenarios passed including cleanup, 1 a failure, 2 bad arguments.

## How long

About 20 s with setup: build and Vite about 12 s, `stand-in-link` about 7 s.

## When something fails

1. Read the scenario's `steps`, `error`, `logs/<device>.main.log` and `shots/`. Decide: app bug,
   harness bug or environment.
2. Re-run only it: `node scripts/verify/run.mjs pairing --only <scenario>`.
3. Fix the root cause and add a unit test where the code allows (`scripts/__tests__/verify-pairing-relay.test.ts`
   covers the stand-ins).
4. Never make it pass by weakening an assertion, skipping a scenario, marking a runnable scenario
   pending, or raising a timeout without a measured reason.

## Cleanup and safety

The same as every suite: devices quit, the stand-in relay closes, `/tmp/cv-<id>/` removed. Only the
local stack; never production Appwrite; never the user's dev profile or running dev app.

## Report back

One line with the result and time, then passed / total and pending, then each failure with its root
cause, and the run folder. Quote the `RESULT:` line as printed.
