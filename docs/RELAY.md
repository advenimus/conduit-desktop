# Relay service

The relay (`relay/`) carries the live link between a phone paired to a desktop (the remote) and that
desktop (the host). Both sides connect out to it over a WebSocket; it forwards their frames to each
other. The frames are end-to-end encrypted by the two devices (the handshake and frame format are in
`docs/PAIRING.md`), so the relay cannot read them: it
never parses, logs or keeps a frame body, and it holds no secret: only the public keys that check
relay tokens (below) and lookup credentials (Lookups, below). It never sees an account session and
never calls the backend.

It is one small Node process (Node 22.18 or later, `ws` as its only dependency) that runs as one more
container beside the backend, behind the same proxy. It keeps who is connected in memory only.

That memory includes when each link's host last left, so a phone that joins while its host is away
can show when the host was last seen. It is kept for the latest 10,000 links, in memory only: never
stored, never logged, and gone when the relay restarts (`lastSeenAt` is then `null` until the host
comes and goes again).

## Relay tokens

Hosts and phones join with a **relay token**, never their account session. A device signed in to
the account mints one per link from the server (`relay_token(p_id)`,
`docs/appwrite-migration/API_CONTRACT.md`) right before it joins or refreshes. The server signs it
with its relay signing key (`docs/APPWRITE.md`, Secrets); the relay checks it with the public half
alone (`RELAY_TOKEN_PUBLIC_KEY`). A token is good at the relay only, for one link, for five minutes,
so a relay that is broken into holds nothing that works anywhere else.

The token is the base64url JSON claims, a dot, then the base64url Ed25519 signature over the ASCII
bytes `conduit-relay-v1.` followed by the claims part:

```
{"u":"<user id>","l":"<link id>","scope":"relay","iat":<seconds>,"exp":<seconds>,"pairing_allowed":true|false,"links":[{"id":"<link id>","host_id":"<host id>"}]}
```

`links` holds the link `l` with its host while the pairing is live (active, or pending with its
code not expired), and is empty once it is not. `pairing_allowed` is the plan rule (`pairing_enabled`
on the tier, or a team member). The server signs a token only for a pairing of the caller's own, in
any status, so a token never speaks for another user's link. The relay refuses a token without the
relay scope, one that lives longer than 10 minutes, and any Appwrite JWT. Vectors:
`relay/src/__vectors__/relay-token.json` (a throwaway key).

## What the relay checks

| When | Check | Answer if it fails |
|---|---|---|
| Upgrade | The `Authorization: Bearer <relay token>` header carries a relay token the relay key signed, with the relay scope, not expired, made for this link | `401` |
| Upgrade | The client address (below) has upgrades left: a burst of `RELAY_UPGRADE_BURST`, refilled one per `RELAY_UPGRADE_REFILL_MS`. Counted before the token is read | `429` with `Retry-After` |
| Upgrade | The user has fewer than `RELAY_MAX_SOCKETS_PER_USER` sockets open | `429` with `Retry-After` |
| Upgrade | The token says the plan includes pairing | `403` |
| Upgrade | The token lists the link as live at the host id given, and was issued after any token that proved the link removed (below) | `404` |
| Upgrade | The relay is not stopping; fewer than `RELAY_MAX_SOCKETS` sockets are open | `503` with `Retry-After` |
| Open link | No fresh token arrived before the link's hold ran out (plus a short grace) | close `4401` |
| Open link, each fresh token | The same checks as on the upgrade, for the same user, link and host | close `4401`, `4403`, `4404` |

The client address is the socket's address. When the socket is one of `RELAY_TRUSTED_PROXIES`, it is
the nearest `X-Forwarded-For` entry from the right that is not itself a trusted proxy; a header with
a missing or non-address entry is ignored. A refusal logs `link-refused` with reason `address-limit`
and no address.

An open link holds on one token until it expires, or for `RELAY_SESSION_MAX_MS` if that is sooner;
the `session` message says when. Every fresh token is checked as on the upgrade, so a removed link, a
lapsed plan or a signed-out device (which can mint no token) loses its link within one hold: five
minutes plus the grace at most. A link cut because it was removed is refused or closed at once (see
"Cutting a removed link at once").

Links are keyed by the user the token names, the host id and the link id. A frame goes only to the
other side of that same key, so it can never reach another user, another host or another link. Each
side of a link has one socket; a newer one replaces the older with close `4409`. A lookup (below) is
a third, separate place on the link and never replaces the remote's socket.

Admission asks no one: a reconnect storm (every link coming back after a relay restart) costs the
relay one signature check per socket and the backend nothing, and a flood of made-up tokens costs
the relay the same.

## Client contract

Connect to `<relay>/link?host=<host id>&link=<link id>&role=host|remote` (ids are lowercase UUIDs) with
`Authorization: Bearer <relay token>`, a token minted for that link. A notification lookup joins as
`role=lookup` with its credential instead (Lookups, below). In production `<relay>` is the backend address with `/v1/relay`.

Binary messages are frames: forwarded unchanged to the other side, at most 65,544 bytes (a larger one
closes the link with `1009`). A frame with nobody on the other side is dropped; the relay keeps
nothing. A frame whose first byte is `1` (a handshake start) is limited per link to
`RELAY_HANDSHAKE_BURST`, then one per `RELAY_HANDSHAKE_REFILL_MS`; extra ones are dropped.

Text messages are control messages, JSON:

| From | Message | Meaning |
|---|---|---|
| Relay | `{"type":"session","expiresAt":<ms>}` | Sent on open and after each accepted refresh: when the link's hold on its current token runs out |
| Relay | `{"type":"peer","state":"up"\|"down"}` | The other side of the link joined or left |
| Relay, to a remote | `{"type":"peer","state":"down","lastSeenAt":<ms>\|null}` | The host is not on the link: sent when the remote joins while the host is away, and when the host leaves. `lastSeenAt` is when the relay last saw that link's host leave (below) |
| Relay | `{"type":"busy","retryAfterMs":<ms>}` | A refresh came less than `RELAY_REFRESH_INTERVAL_MS` after the last, so it was not checked; send it again after that long |
| Client | `{"type":"refresh","token":"<relay token>"}` | A fresh relay token for the same link; must arrive before `expiresAt` |

Any other text message closes the link with `1008`. So does sending text messages faster than a
client ever needs to: each socket may send 3 at once, then one per `RELAY_REFRESH_INTERVAL_MS` (at
least one a second). A client that refreshes as below never comes near it.

A control message the relay would send to a socket that already has `RELAY_BACKPRESSURE_BYTES` or
more queued and unread is not sent: the socket is closed with `1013` instead. Control messages have
no sender the relay could pause, so this is what keeps a socket that never reads from growing the
relay's memory with replies.

Close codes: `1000` a lookup's time is over or its host left, `4401` token ran out or refused, `4403` plan without pairing, `4404` link removed,
`4409` replaced by a newer socket, `1011` the relay failed on a message, `1012` relay restarting,
`1013` reader too slow, `1008` unknown control message, too many control messages or too many
pings, `1009` frame too big. The codes a client acts on are in `relay/src/__vectors__/close-codes.json`, which the relay's
and the desktop's tests check their own codes against.

`4404` on an open link, or `404` on the upgrade of a link a client already kept, means the pairing may
have been removed. Anything on the path can answer `404`, so a client asks the server before it drops
anything: the host reads its pairings' status, the phone the next relay token (`docs/PAIRING.md`,
"Removing a phone").

Clients (the desktop's `electron/services/relay/relay-link.ts` is the reference):

- Reconnect after any drop with full-jitter backoff: a random wait up to a ceiling that doubles from
  0.5 s to 30 s. Wait out `Retry-After` first. Never retry at a fixed interval. The ceiling starts
  again from 0.5 s only after a socket stayed open for 60 s, not when it merely opened, so a relay
  that accepts and drops at once still meets the full backoff.
- Mint a relay token for each join; never retry with a refused one.
- Send a fresh relay token over the open link two minutes before `expiresAt`, or halfway to it when
  less than four minutes are left.
- Token budget, the same on every client: what the relay sends never decides how often a device asks
  the server for a relay token (`relay_token`).
  - Each side of each link mints at most 4 tokens at once, then one per 30 s (a token bucket: 4
    tokens, one back every 30 s). A join or refresh that finds it empty waits for the next one.
  - A refresh is never sent sooner than 10 s or later than 3 minutes after it is set. `session` sets
    it two minutes before `expiresAt` (halfway to it when less than four minutes are left); `busy` sets it to its
    `retryAfterMs`, or to 30 s when it names none. A value out of range is held to those bounds, and
    one that is not a finite number counts as 3 minutes. A 30 s wait after a `busy` with no value
    keeps the retry well inside the current token's life; 3 minutes could outlast it.
  - From the moment a socket opens until it closes, one refresh is always pending: opening sets one
    at 3 minutes, and sending one sets the next at 3 minutes. A `session` or `busy` may bring the
    pending refresh sooner, never later.
- Every span a client keeps (reconnect backoff, the 60 s a socket must stay open, the token budget,
  when the next refresh is due, the no-answer grace below) is timed on a clock that only moves
  forward (`performance.now()` on the desktop), never on the wall clock, so setting the computer's
  or phone's clock back or forward neither stalls nor speeds them. Only a timestamp from the relay
  or the server (`expiresAt`) is read against the wall clock. That clock and timers stop while the
  computer sleeps, so on a wake a link with a socket, open or still joining, is closed and joins again
  only with a token minted then that lists it as live. A wake is the OS resume signal, or, where none comes (Linux with no logind,
  a macOS dark wake), the wall clock found more than 5 s ahead of the forward-only clock since the
  last look; the desktop looks every 5 s and before every frame it serves or sends.
- Liveness: every minted token says whether the link is live. Read the claims part (base64url JSON);
  when its `links` does not list the link, or `relay_token` answers `P0002` ("no such pairing"),
  treat it exactly as `4404`: close the link, never dial it again, and handle the removal
  (`docs/PAIRING.md`, "Removing a phone"). Together with the bullets above, a removed link is closed
  within about 3 minutes by the device itself, whatever the relay does.
- No answer: when `relay_token` gives no answer about the link (the server cannot be reached, any
  other error, or a token whose claims cannot be read), keep the open link and try the refresh again
  10 s later, within the token budget. A link is served for at most 5 minutes (one token's life, the
  desktop's `LIVE_ANSWER_GRACE_MS`) after the last token that listed it as live. Then close it with
  `1000` and send and accept nothing on it; dial it again only with a token that lists it as live.
  An honest relay drops a link whose token ran out by then anyway, so this costs a working link
  nothing, and a relay that keeps forwarding cannot keep a link served without the server. A link
  that is not open never joins without a live token.
- Stop on `4409`. On `404` and `4404` the host stops that link until it starts again and asks the
  server which links were removed; the phone joins again with backoff and stops once a fresh token no
  longer lists the link. Keep trying slowly (at the 30 s ceiling) on `403` and `4403`,
  so a renewed plan brings the link back.
- The relay pings every `RELAY_PING_MS` with a fresh random payload and ends a socket that has not
  answered the last ping by the next one. Only a pong that echoes that payload counts (RFC 6455 asks
  every client to echo it; `ws` and Apple's `URLSessionWebSocketTask` do), so a client that never
  reads cannot stay on by sending pongs it was not asked for. A client that hears no ping for well
  over that (the desktop uses 75 s) takes the link as dead and dials again.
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
| The link was not cut as removed in the last 15 minutes | `404` |
| The host of that user's link is on the relay now | `409` |
| The user has fewer than `RELAY_MAX_SOCKETS_PER_USER` sockets | `429` |

A lookup upgrade also counts against its client address, like any other (see "What the relay checks").

A lookup joins only while the link's host is on, and the host's own socket was admitted, and keeps
proving itself, with relay tokens that carry the account's live links and plan. So a removed
pairing, a lapsed plan or an ended session leaves nothing for a lookup to reach.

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

A device that removed a pairing (`pairing_remove`, `docs/PAIRING.md`) mints a relay token for that
link after the removal and asks the relay to cut it:

```
POST <relay http>/revoke?link=<link id>        Authorization: Bearer <relay token for that link>
```

`<relay http>` is the relay address over HTTP: `https` where the link uses `wss`. The relay checks the
token as on an upgrade; it must be made for the link named. Only when the token no longer lists the
link as live does it cut: every socket of that user's link, on any host id, that joined or last
refreshed with a token issued no later than this one is taken off the link and closed with `4404`
(a later token listed the link, so that socket's link is live). The link is remembered as cut for 15
minutes, longer than any token lives, so an older token that still lists it (one minted before the
removal) is refused with `404` on an upgrade and closes the link on a refresh. At most 100,000 cut
links are remembered, the oldest going first.

| Answer | Meaning |
|---|---|
| `204` | The link is not live for the caller; its sockets, if any, were cut |
| `409` | The token lists the link as live: nothing was cut |
| `401` | No valid relay token for that link |
| `429` with `Retry-After` | More than 10 revokes by this user at once (then one every 3 s) |
| `503` with `Retry-After` | The relay is stopping |
| `404` | Not a revoke (another method, path, or a link id that is not a lowercase UUID) |

Why this way: it needs no secret shared between the backend and the relay, and no path from the
backend to the relay. The server signs tokens only for the caller's own pairings, so a caller can
only ever cut its own user's links, and only links the server has already ended; the call is safe
for any signed-in device to make. Two devices make it: the one that removed the pairing, right after
the server accepted it, and the host, whose own socket on the link is closed with `4404` and which
then checks the server and drops the link. If no device reaches the relay (both offline at that
moment), an open link is closed at its next fresh token or when its hold runs out, within five
minutes and the grace.

## Back-pressure

When the reader's send buffer passes `RELAY_BACKPRESSURE_BYTES` (1 MiB) the relay stops reading from
every socket that sends to it (a host's remote and its lookup alike) until the reader drains, so one
device on a stalled network cannot grow the relay's memory. A reader still behind
`RELAY_STUCK_READER_MS` after its first sender was paused is taken off the link and closed with
`1013`, and its senders go on.

## Health and stopping

Public `GET /v1/relay/health` returns HTTP 200 with `{"status":"ok"}` while the relay can accept new
links. It returns HTTP 503 with `{"status":"unavailable"}` when draining, at the global socket limit or
above the configured event-loop lag threshold. Every five seconds a timer captures p99 delay and resets
the histogram. Health requests read that sample without changing the measurement window. Responses
use `Cache-Control: no-store`.

Health checks have a separate budget from WebSocket upgrades. Each client address (IPv6 /64) gets a
burst of 10, refilling one per second. The relay allows a burst of 100 overall, refilling 100 per second,
and tracks at most 2,048 client buckets. Throttled checks get HTTP 429 with `Retry-After: 1`.
Use a monitor interval of 30 seconds or more. Keep the trusted proxy address in sync with the actual
proxy peer so different clients get distinct budgets.

Docker uses `GET /v1/relay/live` over container loopback. This check ignores socket capacity and the
public rate limit. It still reports a draining or lagging process as unhealthy. Leave the proxy on a
separate network peer, never a loopback forwarder. An external uptime check and a process restart
policy cover different failures.

Only local test processes bound to loopback may opt in to `GET /v1/relay/diagnostics`. It adds
`sockets`, `links`, `rssMiB` and `eventLoopP99Ms` for the verification and load harnesses. Non-loopback
clients get HTTP 404 on both private paths. Do not publish either through a local proxy.

A request whose target is not a URL gets HTTP 400. An invalid upgrade target gets HTTP 404.

No one request or socket can stop the relay: a request or message the relay fails on is logged
(`request-failed`, `upgrade-failed`, `message-failed`, with the error's name only) and ends only
itself, with `500`, a dropped connection or close `1011`. An error of the listening server itself
(running out of file handles, say) is logged as `server-error` and costs only that connection.

On `SIGTERM` or `SIGINT` the relay stops accepting links, then closes the open ones with `1012`
spread over `RELAY_SHUTDOWN_SPREAD_MS` so clients do not all come back in the same second.

Logs are JSON lines with event names, counts and close codes only: never a frame, a token, a session
or a user id.

## Settings

Everything comes from the environment; nothing about a real server is in this repo.

| Variable | Default | Meaning |
|---|---|---|
| `RELAY_TOKEN_PUBLIC_KEY` | required | The public half of the server's relay signing key: 32 bytes as base64url |
| `RELAY_HOST`, `RELAY_PORT` | `0.0.0.0`, `8080` | Where it listens |
| `RELAY_BASE_PATH` | `/v1/relay` | Path prefix the proxy routes to it |
| `RELAY_SESSION_MAX_MS` | `300000` | The longest an open link holds on one token (1 s to 10 minutes, at least twice `RELAY_REFRESH_INTERVAL_MS`); lower it to make links prove themselves more often |
| `RELAY_REFRESH_INTERVAL_MS` | `10000` | Least time between two refreshes of one link that the relay checks; one sooner gets `busy` |
| `RELAY_EXPIRY_GRACE_MS` | `30000` | Grace after a link's hold runs out |
| `RELAY_PING_MS` | `30000` | Heartbeat |
| `RELAY_MAX_SOCKETS` | `4000` | Sockets in total |
| `RELAY_MAX_SOCKETS_PER_USER` | `40` | Sockets per user |
| `RELAY_BACKPRESSURE_BYTES` | `1048576` | Reader buffer that pauses the sender |
| `RELAY_STUCK_READER_MS` | `30000` | How long a reader may stay behind |
| `RELAY_UPGRADE_BURST`, `RELAY_UPGRADE_REFILL_MS` | `40`, `1000` | Upgrades per client address: a burst (as large as one user's socket cap), then one per refill interval. An IPv6 client is counted by its /64 |
| `RELAY_TRUSTED_PROXIES` | unset | Comma-separated addresses and ranges (`10.0.0.5`, `172.18.0.0/16`) of the proxies in front of the relay. Only a request from one of these has its `X-Forwarded-For` read; any other request is counted under the socket's own address. Unset: every request is counted under the socket's address, so behind a proxy all clients share one allowance |
| `RELAY_HANDSHAKE_BURST`, `RELAY_HANDSHAKE_REFILL_MS` | `5`, `10000` | Handshake starts per link |
| `RELAY_RETRY_AFTER_SECONDS` | `5` | `Retry-After` on `429` and `503` |
| `RELAY_SHUTDOWN_SPREAD_MS` | `5000` | Spread of the closes on stop |
| `RELAY_TEST_DIAGNOSTICS` | off | Set to `1` only for a local test process on a loopback address. The relay refuses this setting on a public bind. |
| `RELAY_UNHEALTHY_LAG_MS` | `1000` | Event-loop delay (p99) that makes health answer `503` |
| `RELAY_LOOKUP_PUBLIC_KEY` | unset | The public half of the server's lookup signing key: 32 bytes as base64url. Unset: every lookup gets `401` |
| `RELAY_LOOKUP_MAX_MS` | `60000` | The longest a lookup stays on a link |

Sizing (measured locally): half a CPU core and 256 MB hold about 1,000 busy links. The proxy in front
costs about 120 KB per socket, so budget it too on a shared server.

## Running it

```bash
cd relay && npx vitest run        # tests (the root `npx vitest run` runs them too)
cd relay && npx tsc --noEmit      # type check
RELAY_TOKEN_PUBLIC_KEY=<public half of the local CONDUIT_RELAY_SIGNING_KEY> RELAY_PORT=8090 node relay/src/main.ts
cd relay && npm run build         # compiles to relay/dist, the JavaScript the image runs
docker build -t conduit-relay relay/
```

The image builds the relay to plain JavaScript and runs `node dist/main.js`. Running the `.ts` source
keeps Node's type stripper loaded, which holds about 12 MiB more of the process's memory in the
container (about 29 MiB on macOS). `relay/src` imports use the `.ts` extension, and a test starts both
the source and the build as their own Node process.

## Load script

`relay/scripts/load.ts` runs the relay as its own Node process on a loopback port, signs relay tokens for its links itself (as the server's `relay_token` does, with a throwaway key), then opens host and phone sockets in several load processes. It never contacts a real server or the local Appwrite stack. Each pair does the real frame shapes of `docs/PAIRING.md`: the phone sends a handshake start, the host answers, then both send transport frames at a set rate. Tokens are refreshed `--refresh-lead-seconds` before they run out, so the long run covers that path too.

```bash
node relay/scripts/load.ts --pairs 1000 --duration 10m            # the 1,000 stream target, about 11,000 frames a second
node relay/scripts/load.ts --pairs 500 --duration 2h --churn-pct-per-min 5 --token-seconds 300 --refresh-lead-seconds 60   # long run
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
- `--token-seconds N` is the life of each relay token (default 300, 60 to 600: the relay refuses tokens living over 10 minutes). The relay makes no backend calls, so there is no stand-in backend; the load of minting tokens on the server (`relay_token`, one per link every few minutes) is a separate check.

### Aiming at a relay that is already running

`--relay-url wss://HOST/v1/relay` (or `ws://`) starts no relay and sends the load to that address: use it for a production-sized server behind its proxy and TLS. There is no default address and the script reads none from the environment; a run without the flag always uses its own loopback relay.

The relay under test must take the script's tokens, so `--token-key KEY` (an Ed25519 private key, PKCS#8 DER as base64, made for the test only) is required with `--relay-url`, and the script prints the `RELAY_TOKEN_PUBLIC_KEY` that relay must be started with. Start a second relay (same image and limits as production, never the production one, and never with production's key) with:

```bash
RELAY_TOKEN_PUBLIC_KEY=<printed by the script>
RELAY_MAX_SOCKETS=4000   RELAY_MAX_SOCKETS_PER_USER=40   # at least 2 x pairs + 200, and 2 x pairs-per-user + 4
RELAY_UPGRADE_BURST=100000   RELAY_UPGRADE_REFILL_MS=1   # the script's sockets all come from one address
node relay/scripts/load.ts --relay-url wss://relay-under-test.example.test/v1/relay --token-key <test key> --pairs 1000 --duration 30m
```

- The script checks the relay's health first and stops if it does not answer.
- The certificate is always checked. For a private CA, set `NODE_EXTRA_CA_CERTS=/path/ca.pem` for the script.
- The harness checks public health each sample. Missing remote metrics appear as dashes in the report and nulls in JSON. Use `docker stats` on the test server for memory and CPU. Older relays may still return RSS and lag.
- `--relay-env`, `--port` and `--gc-probe-seconds` belong to a relay the script starts, so they are refused with `--relay-url`.

The live `pairing` suite starts the relay as a Node process for each scenario
(`scripts/verify/lib/relay-service.mjs`), with the public half of the local stack's
`CONDUIT_RELAY_SIGNING_KEY` (added to the local env file when a stack from before relay tokens lacks
it). Behind the local stack's proxy the container works with the labels `traefik.enable=true`,
`traefik.constraint-label-stack=appwrite`, `traefik.docker.network=appwrite`, a router on entrypoint
`appwrite_web` with rule ``PathPrefix(`/v1/relay`)``, and service port `8080`, on the `appwrite`
network with `RELAY_TOKEN_PUBLIC_KEY` set. Set `RELAY_TRUSTED_PROXIES` to the address range of that
proxy's network, or every client counts as the proxy's address and shares one upgrade allowance.

Production deployment, its address, proxy and monitoring configuration live outside this repo.
