# Relay service

The relay (`relay/`) carries the live link between a phone paired to a desktop (the remote) and that
desktop (the host). Both sides connect out to it over a WebSocket; it forwards their frames to each
other. The frames are end-to-end encrypted by the two devices (the handshake and frame format are in
`docs/PAIRING.md`), so the relay cannot read them: it
never parses, logs or keeps a frame body, and it holds no secret: only the public key that checks
lookup credentials (Lookups, below).

It is one small Node process (Node 22.18 or later, `ws` as its only dependency) that runs as one more
container beside the backend, behind the same proxy. It keeps who is connected in memory only.

That memory includes when each link's host last left, so a phone that joins while its host is away
can show when the host was last seen. It is kept for the latest 10,000 links, in memory only: never
stored, never logged, and gone when the relay restarts (`lastSeenAt` is then `null` until the host
comes and goes again).

## What the relay checks

| When | Check | Answer if it fails |
|---|---|---|
| Upgrade | The `Authorization: Bearer <jwt>` header carries an Appwrite JWT that has not expired and that `GET /account` accepts for the same user it names | `401` |
| Upgrade | The user has fewer than `RELAY_MAX_SOCKETS_PER_USER` sockets open | `429` with `Retry-After` |
| Upgrade | The user's plan includes pairing (`relay_access`, `pairing_enabled` on the tier or a team member) | `403` |
| Upgrade | The link id is one of the user's live pairings (active, or pending and not expired) and belongs to the host id given | `404` |
| Upgrade | The backend answered in time and the queue of backend calls is not full; the relay is not stopping; fewer than `RELAY_MAX_SOCKETS` sockets are open | `503` with `Retry-After` |
| Open link | No fresh JWT arrived before the current one expired (plus a short grace) | close `4401` |
| Open link, every `RELAY_RECHECK_MS` (spread) | The JWT is still accepted (sign-out and session removal end it), the plan still includes pairing, the link is still live | close `4401`, `4403`, `4404` |

A link cut because it was removed is refused or closed at once (see "Cutting a removed link at once").

Links are keyed by the user the session proves, the host id and the link id. A frame goes only to the
other side of that same key, so it can never reach another user, another host or another link. Each
side of a link has one socket; a newer one replaces the older with close `4409`. A lookup (below) is
a third, separate place on the link and never replaces the remote's socket.

The backend calls (`GET /account` and the `relay_access` RPC through the `api` function) use the
caller's own JWT. At most `RELAY_APPWRITE_CONCURRENCY` run at once; the rest wait in a queue of
`RELAY_APPWRITE_QUEUE`, and past that the relay answers `503`. This is what stops a reconnect storm
(every link coming back after a relay restart) from overloading the backend. One user's plan and
links answer is reused for `RELAY_ACCESS_CACHE_MS`, and concurrent lookups for one user share one
call. A link id the kept answer does not know is refused only on an answer asked after the upgrade
arrived, so a link paired a moment ago (a second computer, or one pairing right after another)
connects at once. Asking afresh for unknown link ids is limited per user: `RELAY_ACCESS_MISS_BURST`
asks, then one per `RELAY_ACCESS_MISS_REFRESH_MS`; lookups that wait together share one fresh ask.
Past that limit the upgrade gets `503` with `Retry-After`, never a `404` from an answer that may
predate the link, so a flood of made-up link ids costs the backend little.

## Client contract

Connect to `<relay>/link?host=<host id>&link=<link id>&role=host|remote` (ids are lowercase UUIDs) with
`Authorization: Bearer <jwt>`. A notification lookup joins as `role=lookup` with its credential
instead (Lookups, above). In production `<relay>` is the backend address with `/v1/relay`.

Binary messages are frames: forwarded unchanged to the other side, at most 65,544 bytes (a larger one
closes the link with `1009`). A frame with nobody on the other side is dropped; the relay keeps
nothing. A frame whose first byte is `1` (a handshake start) is limited per link to
`RELAY_HANDSHAKE_BURST`, then one per `RELAY_HANDSHAKE_REFILL_MS`; extra ones are dropped.

Text messages are control messages, JSON:

| From | Message | Meaning |
|---|---|---|
| Relay | `{"type":"session","expiresAt":<ms>}` | Sent on open and after each accepted refresh: when the current session runs out |
| Relay | `{"type":"peer","state":"up"\|"down"}` | The other side of the link joined or left |
| Relay, to a remote | `{"type":"peer","state":"down","lastSeenAt":<ms>\|null}` | The host is not on the link: sent when the remote joins while the host is away, and when the host leaves. `lastSeenAt` is when the relay last saw that link's host leave (below) |
| Relay | `{"type":"busy","retryAfterMs":<ms>}` | A refresh could not be checked now (backend trouble, or one came less than `RELAY_REFRESH_INTERVAL_MS` after the last); send it again after that long |
| Client | `{"type":"refresh","jwt":"<jwt>"}` | A fresh JWT for the same user; must arrive before the current one expires |

Any other text message closes the link with `1008`.

Close codes: `1000` a lookup's time is over or its host left, `4401` session expired or refused, `4403` plan without pairing, `4404` link removed,
`4409` replaced by a newer socket, `1012` relay restarting, `1013` reader too slow, `1008` unknown
control message or too many pings, `1009` frame too big.

`4404` on an open link, or `404` on the upgrade of a link a client already kept, means the pairing was
removed: the phone shows its "removed" screen once and drops that host (`docs/PAIRING.md`, "Removing a
phone").

Clients (the desktop's `electron/services/relay/relay-link.ts` is the reference):

- Reconnect after any drop with full-jitter backoff: a random wait up to a ceiling that doubles from
  0.5 s to 30 s. Wait out `Retry-After` first. Never retry at a fixed interval.
- After a `401` or `4401`, mint a fresh JWT; never retry with the refused one.
- Send a fresh JWT a couple of minutes before `expiresAt`.
- Stop on `404`, `4404` and `4409`. Keep trying slowly (at the 30 s ceiling) on `403` and `4403`,
  so a renewed plan brings the link back.
- The relay pings every `RELAY_PING_MS` and ends a socket that missed a pong. A client that hears no
  ping for well over that (the desktop uses 75 s) takes the link as dead and dials again.
- The relay answers a client's own ping only while its send queue to that client is under
  `RELAY_BACKPRESSURE_BYTES`; a client that sends more than 3 pings in a row while past it is closed
  with `1008`. The desktop holds the relay to the same rule (1 MiB), so neither side can grow the
  other's memory with pings it never reads the answers to.

## Lookups

A paired phone's notification extensions take a short look at the host (press and hold fetches the
question a push is about, `docs/REMOTE_LINK.md`, Pushes to the phone). They have no account session.
They join as a **lookup**, beside the phone app's own socket, with a **lookup credential** the server
signed for that one pairing:

```
<relay>/link?host=<host id>&link=<link id>&role=lookup        Authorization: Bearer <lookup credential>
```

The credential is the base64url JSON claims `{"u":"<user id>","h":"<host id>","l":"<link id>","exp":<seconds>}`,
a dot, then the base64url Ed25519 signature over the ASCII bytes `conduit-lookup-v1.` followed by the
claims part. The server signs it with its lookup signing key (`docs/APPWRITE.md`, Secrets) when the
phone registers for pushes (`pairing_push_register`); it lasts 30 days and the phone gets a new one
each time it registers. The relay checks it with the public half alone. Vectors:
`relay/src/__vectors__/lookup-credential.json` (a throwaway key).

| Check on the upgrade | Answer if it fails |
|---|---|
| The relay has a lookup key, the credential's signature checks out, it has not run out, and it names this host and link | `401` |
| The link was not cut as removed in the last hour | `404` |
| The host of that user's link is on the relay now | `409` |
| The user has fewer than `RELAY_MAX_SOCKETS_PER_USER` sockets | `429` |

A lookup needs no backend call: it joins only while the link's host is on, and the host's own socket
was admitted, and is re-checked, with the host's session against the account's live links and plan.
So a removed pairing, a lapsed plan or an ended session leaves nothing for a lookup to reach.

Once on the link:

- The lookup hears `{"type":"peer","state":"up"}` at once. It is sent no `session` message and may
  send no text message (any closes it with `1008`).
- Its frames reach the host with one byte in front, `0x80` (the lookup lane), on the host's one
  socket. A host frame whose first byte is `0x80` goes, without that byte, to the lookup, and never to
  the remote. A remote or a lookup frame that starts with `0x80` is dropped. The host's lane frames
  may be one byte over the frame limit; every other frame keeps the limit.
- Its handshake starts are limited apart from the remote's (same `RELAY_HANDSHAKE_*` numbers).
- A lookup that falls behind past `RELAY_BACKPRESSURE_BYTES` is closed with `1013` at once, so it
  never holds the host's socket back.
- When the host leaves, the lookup hears `{"type":"peer","state":"down"}` and is closed with `1000`.
  It is closed with `1000` after `RELAY_LOOKUP_MAX_MS` in any case. A newer lookup on the same link
  replaces it with `4409`. Cutting a removed link cuts its lookup with `4404`.
- The host is told nothing when a lookup comes or goes.

A lookup never reconnects: it asks, takes its answer and leaves.

## Cutting a removed link at once

A device that removed a pairing (`pairing_remove`, `docs/PAIRING.md`) asks the relay to cut it:

```
POST <relay http>/revoke?link=<link id>        Authorization: Bearer <jwt>
```

`<relay http>` is the relay address over HTTP: `https` where the link uses `wss`. The relay checks the
session as on an upgrade, then asks the backend for the caller's links afresh, whatever it had cached.
Only when that fresh answer no longer has the link does it cut: every socket of that user's link, on
any host id, is taken off the link and closed with `4404`; the fresh answer replaces the cached one,
so the phone joining again gets `404` at once; and the link is remembered as cut for an hour, so an
upgrade decided on an older answer (one still in flight when the link was cut) is closed with `4404`
as it opens.

| Answer | Meaning |
|---|---|
| `204` | The link is not live for the caller; its sockets, if any, were cut |
| `409` | The backend still has the link: nothing was cut |
| `401` | No valid session |
| `429` with `Retry-After` | More than 10 revokes by this user at once (then one every 3 s) |
| `503` with `Retry-After` | The backend could not answer, or the relay is stopping |
| `404` | Not a revoke (another method, path, or a link id that is not a lowercase UUID) |

Why this way: it needs no secret shared between the backend and the relay, and no new path from the
backend to the relay. A caller can only ever cut its own user's links, and only links the backend has
already ended, so the call is safe for any signed-in device to make. Two devices make it: the one that
removed the pairing, right after the server accepted it, and the host, whose own socket on the link
is closed with `4404` and which then checks the server and drops the link. If no device reaches the
relay (both offline at that moment), the cached answer runs out within `RELAY_ACCESS_CACHE_MS` and an
open link is closed at its next re-check (`RELAY_RECHECK_MS`), as before.

## Back-pressure

When the reader's send buffer passes `RELAY_BACKPRESSURE_BYTES` (1 MiB) the relay stops reading from
every socket that sends to it (a host's remote and its lookup alike) until the reader drains, so one
device on a stalled network cannot grow the relay's memory. A reader still behind
`RELAY_STUCK_READER_MS` after its first sender was paused is taken off the link and closed with
`1013`, and its senders go on.

## Health and stopping

`GET /v1/relay/health` answers `200` with `{status, sockets, links, backendCallsActive,
backendCallsWaiting, rssMiB, eventLoopP99Ms}`, and `503` while stopping or when the event loop lags
past `RELAY_UNHEALTHY_LAG_MS`. It never asks the backend: a backend blip must not mark the relay
unhealthy and restart it, which would start a reconnect storm.

On `SIGTERM` or `SIGINT` the relay stops accepting links, then closes the open ones with `1012`
spread over `RELAY_SHUTDOWN_SPREAD_MS` so clients do not all come back in the same second.

Logs are JSON lines with event names, counts and close codes only: never a frame, a JWT, a session or
a user id.

## Settings

Everything comes from the environment; nothing about a real server is in this repo.

| Variable | Default | Meaning |
|---|---|---|
| `APPWRITE_ENDPOINT` | required | Backend API base, for example the internal address on the Docker network |
| `APPWRITE_PROJECT_ID` | required | Backend project |
| `APPWRITE_API_FUNCTION_ID` | `api` | The api function |
| `RELAY_HOST`, `RELAY_PORT` | `0.0.0.0`, `8080` | Where it listens |
| `RELAY_BASE_PATH` | `/v1/relay` | Path prefix the proxy routes to it |
| `RELAY_APPWRITE_CONCURRENCY` | `8` | Backend calls at once (1 to 64) |
| `RELAY_APPWRITE_QUEUE` | `512` | Backend calls waiting before `503` |
| `RELAY_APPWRITE_TIMEOUT_MS` | `5000` | One backend call |
| `RELAY_ACCESS_CACHE_MS` | `60000` | How long a user's plan and links answer is reused |
| `RELAY_ACCESS_MISS_REFRESH_MS` | `5000` | Once a user's burst is spent, least time between fresh asks about unknown link ids (`0`: no limit) |
| `RELAY_ACCESS_MISS_BURST` | `3` | Fresh asks about unknown link ids a user gets at once (1 to 100) |
| `RELAY_RECHECK_MS` | `300000` | Re-check of each open link (spread 75 to 125 percent) |
| `RELAY_REFRESH_INTERVAL_MS` | `10000` | Least time between two refreshes of one link that the relay checks; one sooner gets `busy` |
| `RELAY_EXPIRY_GRACE_MS` | `30000` | Grace after a JWT's expiry |
| `RELAY_PING_MS` | `30000` | Heartbeat |
| `RELAY_MAX_SOCKETS` | `4000` | Sockets in total |
| `RELAY_MAX_SOCKETS_PER_USER` | `40` | Sockets per user |
| `RELAY_BACKPRESSURE_BYTES` | `1048576` | Reader buffer that pauses the sender |
| `RELAY_STUCK_READER_MS` | `30000` | How long a reader may stay behind |
| `RELAY_HANDSHAKE_BURST`, `RELAY_HANDSHAKE_REFILL_MS` | `5`, `10000` | Handshake starts per link |
| `RELAY_RETRY_AFTER_SECONDS` | `5` | `Retry-After` on `429` and `503` |
| `RELAY_SHUTDOWN_SPREAD_MS` | `5000` | Spread of the closes on stop |
| `RELAY_UNHEALTHY_LAG_MS` | `1000` | Event-loop delay (p99) that makes health answer `503` |
| `RELAY_LOOKUP_PUBLIC_KEY` | unset | The public half of the server's lookup signing key: 32 bytes as base64url. Unset: every lookup gets `401` |
| `RELAY_LOOKUP_MAX_MS` | `60000` | The longest a lookup stays on a link |

Sizing (measured locally): half a CPU core and 256 MB hold about 1,000 busy links. The proxy in front
costs about 120 KB per socket, so budget it too on a shared server.

## Running it

```bash
cd relay && npx vitest run        # tests (the root `npx vitest run` runs them too)
cd relay && npx tsc --noEmit      # type check
APPWRITE_ENDPOINT=http://localhost:8085/v1 APPWRITE_PROJECT_ID=conduit-dev RELAY_PORT=8090 node relay/src/main.ts
cd relay && npm run build         # compiles to relay/dist, the JavaScript the image runs
docker build -t conduit-relay relay/
```

The image builds the relay to plain JavaScript and runs `node dist/main.js`. Running the `.ts` source
keeps Node's type stripper loaded, which holds about 12 MiB more of the process's memory in the
container (about 29 MiB on macOS). `relay/src` imports use the `.ts` extension, and a test starts both
the source and the build as their own Node process.

## Load script

`relay/scripts/load.ts` runs the relay as its own Node process on a loopback port in front of the test fake of Appwrite (`relay/src/__tests__/fake-appwrite.ts`), then opens host and phone sockets in several load processes. It never contacts a real server or the local Appwrite stack. Each pair does the real frame shapes of `docs/PAIRING.md`: the phone sends a handshake start, the host answers, then both send transport frames at a set rate. Sessions refresh before they expire and the relay's own re-checks run, so the long run covers those paths too.

```bash
node relay/scripts/load.ts --pairs 1000 --duration 10m            # the 1,000 stream target, about 11,000 frames a second
node relay/scripts/load.ts --pairs 500 --duration 2h --churn-pct-per-min 5 --jwt-seconds 300 --refresh-lead-seconds 60   # long run
node relay/scripts/load.ts --help
```

It prints one row every `--sample` (sockets held, frames sent and received a second, host to phone p50/p95/p99 and max in ms, errors, relay RSS and heap, relay CPU, event-loop lag of the relay and of the load processes) and writes `samples.jsonl`, `summary.json` and `summary.md` to `--out` (a new temp folder by default). Defaults are the 084 spike's: 2 links per user, each host sends 10 frames a second of 1 KB, each phone 1 frame a second of 64 bytes. Latency is measured from the host's send to the phone's receive on one clock, from the end of the ramp on.

- Memory is read from inside the relay (a preload in `relay/scripts/load/memory-probe.ts`). Every `--gc-probe-seconds` the relay process forces a garbage collection and records the live heap, so growth shows apart from collector noise. Growth figures are only meaningful for runs of half an hour or more.
- `--churn-pct-per-min` drops and reconnects that share of pairs each minute, so join and leave paths are exercised. A reconnected pair starts its frame numbers again.
- The event-loop figures subtract the sampling timer's own period, so an idle loop reads about 0.
- Check `loadLag99` in the output: if the load processes lag more than a few ms, the numbers measure the load script, not the relay. Add `--workers`.
- Settings of the relay under test come from `--relay-env KEY=VALUE`. The socket caps are raised to fit the run unless given.
- The relay runs without a CPU limit here. The container figures in "Settings" (half a core) are checked against the relay CPU column: a run that stays under 50 percent fits.
- By default the script starts its own relay from the `.ts` source, so its memory figures are about 29 MiB (macOS) above what the image holds. To measure what ships, aim it at the container with `--relay-url`.
- It never calls a real backend, so session-check load on Appwrite is a separate check.

### Aiming at a relay that is already running

`--relay-url wss://HOST/v1/relay` (or `ws://`) starts no relay and sends the load to that address: use it for a production-sized server behind its proxy and TLS. There is no default address and the script reads none from the environment; a run without the flag always uses its own loopback relay.

The relay checks every session with its backend, so the relay under test needs a backend that knows the script's sessions. The script keeps the test fake of Appwrite for that, and `--fake-listen HOST:PORT` (default loopback, allowed only with `--relay-url`) opens it on an address the relay can reach. It only answers sessions it issued itself, so use it on a private network and stop it with the run. Start a second relay (same image and limits as production, never the production one) with:

```bash
APPWRITE_ENDPOINT=http://LOAD_MACHINE:9000/v1   APPWRITE_PROJECT_ID=relay-test
RELAY_MAX_SOCKETS=4000   RELAY_MAX_SOCKETS_PER_USER=40   # at least 2 x pairs + 200, and 2 x pairs-per-user + 4
node relay/scripts/load.ts --relay-url wss://relay-under-test.example.test/v1/relay --fake-listen 0.0.0.0:9000 --pairs 1000 --duration 30m
```

- The script checks the relay's health first and stops if it does not answer.
- The certificate is always checked. For a private CA, set `NODE_EXTRA_CA_CERTS=/path/ca.pem` for the script.
- Relay memory comes from the health answer, so only RSS is read (whole MiB, once a second); relay CPU and live heap read as 0. Watch CPU with `docker stats` on the server.
- `--relay-env`, `--port` and `--gc-probe-seconds` belong to a relay the script starts, so they are refused with `--relay-url`.

The live `pairing` suite starts the relay as a Node process against the local Appwrite for each
scenario (`scripts/verify/lib/relay-service.mjs`). Behind the local stack's proxy the container works
with the labels `traefik.enable=true`, `traefik.constraint-label-stack=appwrite`,
`traefik.docker.network=appwrite`, a router on entrypoint `appwrite_web` with rule
``PathPrefix(`/v1/relay`)``, and service port `8080`, on the `appwrite` network with
`APPWRITE_ENDPOINT=http://appwrite/v1`.

Production deployment, its address, proxy and monitoring configuration live outside this repo.
