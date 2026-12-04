# 084 findings: lean relay check

Spike for ticket [084](../issues/084-spike-lean-relay-check.md). Gates [088](../issues/088-relay-service.md) (Relay service) and shapes [089](../issues/089-pair-a-remote-from-the-host.md). Builds on [085-handshake-library.md](085-handshake-library.md): the relay only forwards opaque Noise frames of at most 65,544 bytes.

## Short answer

**Yes. A lean relay holds about 50 streams with room to spare, and about 1,000 streams in a container of half a CPU core and 256 MB. The relay itself is not what breaks first. What breaks first is the backend: every connect checks the user's session (and, per D18, the plan) against Appwrite, and a relay restart with many links makes all of them reconnect at once. Unthrottled, that storm took the whole local Appwrite down for about 45 seconds and crashed its function executor. With the relay capping its own Appwrite calls, every link came back.**

| Question | Answer |
|---|---|
| Does it hold about 50 streams? | Yes. 50 streams at 10 frames a second: 3 percent of one core, 51 MiB, latency p95 3.7 ms, nothing lost (verified, run) |
| How far beyond? | 1,000 streams (2,000 sockets, 11,000 frames a second) on half a core: latency p95 15 ms, nothing lost. Saturates near 30,000 frames a second per half core (verified, run) |
| What breaks first? | (1) Session and plan checks in a reconnect storm, (2) a reader that stops reading, if the relay has no back-pressure, (3) CPU, far later. Details below |
| Production Appwrite version | **2.3.0**, from the repo docs; not checked live (never contacted production) |
| Production server size | **Not in the repo docs. Question for the owner** (below). Assumed small and shared |

Throwaway code, results and raw logs are outside the repo in the session scratch folder `relay084/` (`app/relay.mjs` the relay, `load.mjs` the load generator, `authbench.mjs`, `jwtprobe.mjs`, `run.sh` and `batch*.sh`, `results/*/summary.json`). Nothing was added to the app.

## Production facts (from the repo, not from the server)

- **Appwrite version: 2.3.0.** `docs/LOCAL_APPWRITE.md` says the local stack is "2.3.0 (same as the production server)"; `appwrite/scripts/setup-local.ts` pins `APPWRITE_VERSION = '2.3.0'`; `docs/appwrite-migration/CUTOVER_RUNBOOK.md` and `GATE_REPORT.md` record the server's upgrade to 2.3.0 on 2026-10-07 and an uptime alert on `/v1/health/version`. Verified from the docs; not verified against the server, by rule. One owner check closes it: `curl https://<server>/v1/health/version`.
- **Database:** production uses the MongoDB adapter, the local stack uses PostgreSQL (`CUTOVER_RUNBOOK.md`). Session checks hit the database, so production's session-check speed can differ from the local numbers here (assumed).
- **The server is shared:** it also runs another app (`CUTOVER_RUNBOOK.md`). The relay's container must not starve it, and a backend outage there hits that app too.
- **Proxy:** Appwrite's installer ships Traefik and routes by container labels; the local stack runs `traefik:3.6`. That production uses the same bundled Traefik is assumed, not verified.
- **Server size:** CPU, memory and current load are written nowhere in the repo (searched `docs/`, `appwrite/` and the migration docs).

**Question for the owner:** how many CPU cores and how much memory does the production server have, and how busy is it today (Appwrite, MongoDB and the other app)? Until then this finding assumes a small VPS of about 2 vCPU and 4 GB shared with Appwrite, and gives the relay **half a core and 256 MB**, which is what every run below used.

## How this was measured

- This Mac (macOS 27.2, arm64), OrbStack VM with 4 CPUs and 6 GB, local Appwrite 2.3.0 (project `conduit-dev`). Production was never contacted.
- **Relay:** about 210 lines of Node 22 with `ws` 8.21.2 (the version already in `node_modules`), in the stock `node:22` image, `--cpus 0.5 --memory 256m` (no swap), on the `appwrite` Docker network, **behind the local stack's own Traefik** at `PathPrefix(/v1/relay)` through container labels, the way D15 puts it behind the existing proxy. Its shape is the one 088 would build: WebSocket upgrade carries an Appwrite JWT (`x-relay-jwt` header); the relay checks it with `GET /v1/account` over the internal network, then checks the plan with one read through the `api` function (D18); links are keyed by user, host id and link id; binary frames go to the peer unchanged; presence lives only in memory; ping heartbeats; a control message refreshes the JWT; frames up to 65,544 bytes (`maxPayload`), no compression.
- **Load:** up to 5 load processes in their own containers on the same network, so traffic crossed Traefik but not the Mac's port forwarding. Running the load on the Mac through the forwarded port added up to seconds of tail latency that had nothing to do with the relay (p95 516 ms against 22 ms in-network at 500 streams), so those runs are discarded.
- A **stream** is one host and one remote socket on one link. The host sends 10 frames a second of 1 KB (a busy chat streaming output); the remote sends one 64-byte frame a second back. Latency is host send to remote receive, both on one clock. 50 throwaway users carried all links.
- Container CPU and memory are from `docker stats` once a second; the relay's own event-loop delay and counters from its stats line. "Mem" is the container's memory use.
- The Mac was also running other agents' work (load average 6 to 11), so tails are a little noisy; medians and the relay's own event-loop numbers are steady.

## Results

### Steady streams (half a core, 256 MB, 60 s each)

| Streams (sockets) | Frames a second through | Relay CPU p50 / max | Relay mem | Traefik CPU p50 / mem | Latency p50 / p95 / p99 / max (ms) | Lost |
|---|---|---|---|---|---|---|
| 50 (100) | about 550 | 2.7% / 10% | 51 MiB | 2.4% / 48 MiB | 1.8 / 3.7 / 4.9 / 8.9 | 0 of 29,450 |
| 200 (400) | about 2,200 | 9% / 17% | 46 MiB | 8.5% / 79 MiB | 4.3 / 10 / 12 / 20 | 0 of 118,000 |
| 500 (1,000) | about 5,500 | 23% / 28% | 59 MiB | 23% / 144 MiB | 10.7 / 21.6 / 25.8 / 68 | 0 of 295,500 |
| 1,000 (2,000) | about 11,000 | 26% / 46% | 63 MiB | 24% / 256 MiB | 6.5 / 14.7 / 19.8 / 73 | 0 of 592,000 |
| 1,000 at 30 frames a second | about 31,000 | **55% / 64% (at its limit)** | 110 MiB | 56% / 285 MiB | 42 / 178 / 379 / 1,041 | 0 of 1,760,000 |
| 500 on a quarter core | about 5,500 | 20% / 26% | 56 MiB | 18% / 239 MiB | 6.5 / 29 / 96 / 345 | 0 of 296,300 |
| 50 big frames (64 KB, 5 a second, 16 MB/s) | 250 | 10% / 18% | 47 MiB | 3% / 143 MiB | 6.4 / 12.3 / 15.4 / 32 | 0 of 14,800 |

- At 30,000 frames a second the half core is used up: the event loop lags (p99 102 ms typical, 1.7 s worst) and latency grows, but still nothing is lost. So the relay's own ceiling on half a core is about **20,000 to 30,000 frames a second**, or about 2,000 streams at the 10-a-second rate used here (verified, run).
- **Traefik costs about as much CPU as the relay, and its memory grows with sockets:** about 48 MiB at 100 sockets, 256 MiB at 2,000, 620 MiB at 5,000 (about 100 to 120 KB per socket). On a shared server, budget the proxy as well as the relay (verified, run).

### Session checks: the real limit

Measured from inside the Docker network against the local Appwrite, by concurrency (15 s each, `authbench.mjs`):

| Check | 1 at a time | 4 | 16 | 64 |
|---|---|---|---|---|
| `GET /v1/account` with the JWT | 151/s, p50 6 ms | 468/s | **680/s**, p95 49 ms | 445/s, p95 273 ms |
| Plan check (one read through the `api` function) | 38/s, p50 25 ms | 76/s | 107/s, p95 311 ms | 150/s, p95 810 ms |

The plan check through the function is 4 to 6 times dearer than the session check, and both get worse past about 16 at once.

### Reconnect storm (relay restarted with every link connected)

| Run | Concurrent Appwrite calls allowed by the relay | Plan check | All back? | Reconnect p50 / p95 |
|---|---|---|---|---|
| 500 streams | **unlimited** | yes | **No. Local Appwrite down about 45 s, function executor crashed** | none came back |
| 1,000 streams | unlimited | yes | No (backend still down from the run before) | none |
| 200 streams | 8 | yes | Yes, 400 of 400 | 4.4 s / 6.8 s |
| 500 streams | 8 | yes | Yes, 1,000 of 1,000 | 13.8 s / 21.8 s |
| 500 streams | 8 | **no** | Yes, 1,000 of 1,000 | 6.4 s / 8.0 s |
| 1,000 streams | 16 | yes | 1,875 of 2,000 within the run | 18.5 s / 37 s |

Clients reconnected with full-jitter exponential backoff (random 0 to 0.5 s, doubling to a 30 s cap).

What happened in the unlimited run (verified, relay and executor logs): within 1 s of the restart about 1,000 sockets were each waiting on Appwrite. `GET /v1/account` itself began timing out at 5 s, JWT minting answered 503, and the function executor (`exc1`) died with PHP "Allowed memory size of 134217728 bytes exhausted". Every check then failed, clients retried, and nothing recovered until the load stopped. On production the same storm would take down sign-in and every `api` call for all Conduit users and the other app on the server (assumed from the shared setup; not run). The executor had to be started by hand (`docker start exc1`); the rest of the stack recovered by itself.

With the relay capping its own Appwrite calls at 8 or 16 and queueing the rest, Appwrite stayed up (executor peak 94% CPU, 42 MiB) and every link came back. Skipping the plan check made recovery about three times faster.

### Session expiry, refresh and revocation

| Check | Result |
|---|---|
| JWT lifetime | Default 900 s. `duration` 1 to 3,600 s accepted; 3,601 refused (400); 0 gives a 500 (verified, `jwtprobe.mjs`) |
| Expired JWT | `GET /v1/account` answers 401 once the JWT is past its expiry (verified) |
| **A JWT dies with its session** | After the session is deleted, its still-unexpired JWT gets 401 (verified). So re-checking the JWT catches sign-out and session removal |
| Expiry without refresh | 30 s JWTs, 10 s grace: all 10 sockets closed with 4401 at 39 to 40 s (verified, run) |
| Refresh before expiry | Same JWTs, refreshed every 20 s over the socket: no socket closed in 60 s, 20 refreshes accepted (verified, run) |
| Revoked session | Re-check every 10 s; deleting user 0's session closed exactly that user's 2 sockets with 4401, about 1 s later (verified, run); the other 8 kept working |

The desktop already mints JWTs (`electron/services/auth/auth-service.ts`, `POST /account/jwts`, reused for 10 minutes), so it needs no new auth path (verified, read).

### Heartbeat, back-pressure, idle presence

| Check | Result |
|---|---|
| Dead peer (network cut, no FIN) | With 5 s pings, all 10 sockets of the cut client were ended 5 s after the cut (verified, run). Without pings the relay would show them online until TCP gave up (minutes) |
| Reader stops reading, **no back-pressure** | 5 remotes stopped reading while their hosts sent 64 KB frames 100 a second. Relay memory rose about 25 MB a second and the container was **killed out of memory after 8 s, dropping every link on the relay**, not just the slow ones (verified, run) |
| Same, **pause the sender** when the reader's buffer passes 1 MiB, resume on drain | Relay memory flat (about 90 MB peak RSS); the hosts were slowed by TCP, as intended (verified, run) |
| Same, **close the slow reader** (1013) at 1 MiB | Slow sockets closed, relay unaffected; later frames for them dropped (verified, run) |
| Idle presence | 2,500 links (5,000 sockets), one small frame each 10 s, connected at about 50 a second with the cap at 16: all connected, none failed. Relay 82 MiB and 15% CPU (about 8 KB a socket over its 45 MiB base); **Traefik 620 MiB** (about 120 KB a socket) (verified, run) |

## What breaks first, in order

1. **Session and plan checks during a reconnect storm.** A relay restart, deploy, crash or network blip makes every link reconnect within seconds. Unthrottled, the checks overload Appwrite and its function executor, which then fails everything else on the server too. This is the one that matters.
2. **A reader that stops reading**, if the relay forwards without back-pressure. One phone on a stalled network can grow the relay's memory until the container is killed, dropping every user's link.
3. **Proxy memory** on a shared server: Traefik used about 120 KB a socket (620 MiB at 5,000 sockets) against the relay's 8 KB.
4. **Relay CPU**, last: about 20,000 to 30,000 frames a second per half core.

## What 088 must do

Owner decision (2026-12-03): **the relay's code lives in this desktop repo next to `appwrite/`**, as a `relay/` folder with its own `package.json`, `Dockerfile` and tests, and runs locally under the live harness. It becomes public at release, like the backend. Real server addresses, proxy and monitoring configuration and keys stay private (a private ops repo or the server only). So nothing below may hard-code a host name: endpoint, project and limits come from the environment.

**Shape**

- One Node process (Node 22 or later) with `ws`, `perMessageDeflate: false` (frames are ciphertext; compression only costs memory), `maxPayload: 65544`. One instance is enough at this size; presence in memory (D15) means a second instance would need shared presence, so do not plan for one.
- Container: half a core and 256 MB is enough for about 1,000 busy streams. Talk to Appwrite on the internal Docker network, not through the public address.
- Local runs: the spike's container labels worked against the local stack's Traefik unchanged (`traefik.enable=true`, `traefik.constraint-label-stack=appwrite`, router rule `PathPrefix(/v1/relay)`, service port 8080). The live harness can start `relay/` the same way, so tests go through the real proxy.

**Session checks**

- Take an Appwrite JWT on the upgrade request; check it with `GET /v1/account` before accepting the socket (refuse with 401, so unauthenticated sockets cost nothing). Never log the JWT.
- Close with 4401 at the JWT's expiry plus a short grace unless the client sent a fresh JWT over the socket first (a small text control message). Clients refresh a few minutes before expiry.
- Re-check the current JWT on a timer (the spike used 10 s for the test; minutes is enough in production) so sign-out and session removal end the link. Cost: one `GET /v1/account` per socket per interval; at 2,000 sockets every 5 minutes that is about 7 a second, against about 680 a second available locally. Skip the plan check on re-checks.
- **Cap the relay's concurrent Appwrite calls (8 to 16) and queue the rest; bound the queue and answer 503 with `Retry-After` when it is full.** This is the fix for the storm, and it belongs in the relay, the one place that sees all connects.
- **Cache the plan result per user** in memory for a few minutes, so a storm does one plan check per user, not per socket. D18's "check the plan on every connect" stays true for any connect after the cache ages out; say in 098 how long the cache may be (assumed acceptable; owner's call if a plan change must apply within seconds).

**Clients (desktop host and phone)**

- Reconnect with full-jitter exponential backoff (random 0 to base, base doubling from 0.5 s to a 30 s cap) and honour `Retry-After`. Measured above; fixed or immediate retries are what make a storm.
- Mint a fresh JWT on reconnect after a 401; never retry with a refused one.

**Back-pressure and limits**

- Check the receiver's `bufferedAmount` after each forward. Past 1 MiB, pause reading from the sender (`ws.pause()`) and resume on the receiver's `drain`. If the receiver stays over the limit for long (say 30 s), close it with 1013 so a stuck phone cannot hold the host paused.
- Limits: frames of at most 65,544 bytes; handshake starts (frame type 1) rate-limited per link (085); a cap on links per user and on sockets in total, refusing with 503 past it; one socket per role per link (a new one replaces the old with 4409, as in the spike).
- Keep no frames: when the peer is absent, drop the frame (the client resends after its new handshake, per 085).

**Heartbeats and presence**

- Ping every 30 s and end a socket that missed one pong. This also keeps proxies and home routers from closing quiet links. Tell the peer `up` or `down` on every join and leave; presence is never stored (D15).

**Health and operations**

- `GET /v1/relay/health`: 200 with counts (sockets, links), memory and event-loop delay; 503 when the event loop lags badly. **Do not make health depend on Appwrite:** a backend blip would mark the relay unhealthy, restart it, and start the very storm above. The uptime alert (D15) watches this endpoint through the proxy, like the existing `/v1/health/version` alert.
- On shutdown (deploy), stop accepting, then close sockets with 1012 spread over several seconds so clients do not all come back in the same second.
- Log counts and close reasons only: never a frame body, a JWT or a session id.

**Tests 088 should add from this** (besides its listed ones): a slow reader does not grow relay memory past the limit; the relay never runs more than its cap of Appwrite calls at once (fake Appwrite that counts); a refreshed JWT keeps the socket and a missing refresh closes it at expiry; a revoked session closes only that user's sockets; health answers while Appwrite is down.

## Still open

- **Production size and load** (owner question above). The relay numbers carry over as shape; the Appwrite session-check rates do not, because production runs MongoDB on different hardware. Re-run `authbench.mjs`-style checks against a staging project on the server before release, never against the production project.
- Real networks: everything here is one machine. Phones on cellular add tens to hundreds of milliseconds per hop (assumed); that changes latency, not relay load.
- TLS: the spike used plain HTTP inside the network. On production TLS ends at the proxy, so the proxy's CPU per socket and per byte will be higher than measured here (assumed).
- Whether production's executor has the same 128 MB PHP memory limit that failed here (not checked).
- Long runs (hours) and memory leaks over days: not run.

## Production server, read on 2026-12-03 (owner's shell, read-only commands)

- 8 cores, 23 GiB memory (about 10 GiB available), no swap, up 16 days.
- Load average about 12 on 8 cores. `appwrite-mongodb` was using about 6 cores (614 percent CPU) at the time; everything else was light (Appwrite 5 percent, Traefik under 1 percent).
- The box is shared with other services (n8n, mssql, several MCP servers, ClickHouse).
- So the relay itself fits easily (the 084 measurements need well under one core), but every session and plan check it makes goes through Appwrite to MongoDB, which is already the busy part. The call cap and per-user cache in 088 matter more than relay CPU. MongoDB's load should be understood before the relay goes live.
