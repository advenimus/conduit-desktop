# Relay load and long run, 2026-12-09

Closes the "101 relay local load" and "084 relay long run" rows of `build/TESTING.md` on this Mac. Script: `relay/scripts/load.ts` (how to run it: `docs/RELAY.md`, "Load script"). Target set by `findings/084-lean-relay-check.md`: 1,000 streams (2,000 sockets, about 11,000 frames a second) hold with nothing lost, and a long run shows no memory growth.

## Short answer

**The target is met on this Mac. 1,000 streams held for 10 minutes with 0 frames lost and p95 1.0 ms. A 2 hour run at 500 streams, with reconnects, session refreshes and re-checks running, had 0 errors and no memory growth (live heap 17.1 to 17.6 MiB, RSS flat at about 155 MiB after the first 15 minutes).** What this does not show is the production-sized case (TLS, a shared 8 core server, real Appwrite): that stays an owner step (last section).

## Setup

- Mac arm64, 18 cores, macOS 27.3, Node 22.23.2. Other agents were working on the Mac the whole time (load average 7 to 9), so the numbers are not a quiet-machine best case.
- The relay runs as its own Node process (`node --expose-gc src/main.ts`, as in the container image) on `127.0.0.1`, with a preload that reports its RSS, heap and CPU once a second. No CPU or memory limit was applied (macOS has none to apply); the CPU column is read against the half core budget instead.
- Backend: the relay test suite's fake Appwrite, in the load script's process. Only `GET /account` and the `relay_access` RPC are answered, instantly, so backend latency is about 0 here. The real Appwrite was never contacted. No proxy and no TLS.
- Load: 2 load processes (1 below 250 pairs; the 10 minute run used 4 by the auto rule). Every pair is a host socket and a phone socket on one link, 2 links per user. The phone sends a handshake start, the host answers, then both send transport frames in the `docs/PAIRING.md` header shape. Hosts send 10 frames a second of 1,024 bytes; phones 1 a second of 64 bytes (the 084 mix). Latency is host send to phone receive on one clock.
- Load process health: p99 event-loop lag of the load processes was 2 ms typical (the table's "loadLag99"; one 21 ms and one 9 ms blip in 2 hours), so the latency numbers are the relay's, not the script's.

## Results

| | 10 minute run | 2 hour run |
|---|---|---|
| Command | `--pairs 1000 --duration 10m` | `--pairs 500 --duration 2h --churn-pct-per-min 5 --jwt-seconds 300 --refresh-lead-seconds 60` |
| Sockets held | 2,000 of 2,000 the whole run | 1,000 (996 to 1,000 during reconnects) |
| Ramp | 2,000 sockets in 21 s, no refusals | 1,000 in 11 s, no refusals |
| Frames a second (sent / received) | 11,023 / 11,023 | 5,496 / 5,496 |
| Host to phone latency p50 / p95 / p99 / max (ms) | 0.3 / 1.0 / 1.8 / 35.8 | 0.3 / 0.7 / 1.2 / 116.5 |
| Phone to host p50 / p95 / p99 (ms) | 0.3 / 1.0 / 1.8 | 0.3 / 0.7 / 1.2 |
| Frames sent / lost / out of order | 6,613,710 / 0 / 0 | 39,570,412 / 0 / 0 |
| Socket errors, unexpected closes, refusals | 0, 0, 0 | 0, 0, 0 |
| Pair reconnects (handshakes) | 0 | 2,998 (handshake round trip p50 0.3, p99 2.0 ms) |
| Session refreshes sent / accepted / `busy` | 0 (first round is at 13 minutes) | 29,645 / 29,645 / 0 |
| Backend calls made by the relay (account / plan) | 5,130 / 2,097, peak 1 at once | 57,417 / 13,785, peak 1 at once |
| Relay CPU, share of one core (median / max) | 27% / 38% | 20% / 27% |
| Relay p99 event-loop lag | 1 ms typical, 9 ms max | 2 ms typical, 4 ms max |
| Relay RSS (min / median / max, MiB) | 165 / 168 / 168 | 142 / 155 / 156 |
| Live heap after forced GC (MiB) | 23.1 first quarter, 23.5 last | 17.1 first quarter, 17.6 last |
| Relay log lines | only `listening` and `stats` | `link-closed:1000` for each churned socket, `stats`; no other event |

The 10 minute run's worst latency row (max 35.8 ms) is the last sample, taken as the run wound down; every earlier 10 second window had p99 under 5.2 ms and max under 28 ms.

### Memory curve, 2 hour run

Sampled every 30 s; every 15 minutes:

| Minute | RSS MiB | Heap MiB (raw) | Heap after forced GC MiB | Sockets |
|---|---|---|---|---|
| 0 | 141.9 | 22.8 | n/a | 1,000 |
| 15 | 153.0 | 23.6 | 16.9 | 996 |
| 30 | 154.5 | 22.7 | 17.1 | 1,000 |
| 45 | 154.9 | 19.6 | 17.7 | 1,000 |
| 60 | 155.4 | 30.4 | 17.6 | 1,000 |
| 75 | 155.5 | 18.5 | 17.3 | 1,000 |
| 90 | 156.1 | 31.9 | 17.4 | 998 |
| 105 | 156.2 | 21.1 | 17.8 | 1,000 |
| 120 | 156.1 | 22.7 | 17.6 | 1,000 |

- RSS rose 142 to 153 MiB in the first 15 minutes (allocator and buffers warming up) and then 153 to 156 MiB over the next 105 minutes: a fitted slope of 1.5 MiB an hour after the first 10 percent. The live heap after a forced collection moved 0.3 MiB an hour (17.1 to 17.6 MiB over the quarters). Raw heap swings between 18 and 33 MiB with the collector and has no trend.
- During those two hours the relay handled 6,000 socket closes (3,000 reconnecting pairs) and 29,645 refreshes, and every socket was re-checked against the backend about 24 times (57,417 account calls), so a leak in join, leave, refresh or re-check would have shown. None did.
- The 10 minute run's fitted slope (8.8 MiB an hour) is not a growth figure: 10 minutes is too short, RSS moved 3 MiB (165 to 168).

## Verdict against the target

| Target (084) | Result |
|---|---|
| 1,000 streams, 2,000 sockets, about 11,000 frames a second hold | Met, 10 minutes, 0 lost |
| Latency in the same range as the spike (p95 15 ms) | Met, p95 1.0 ms (loopback, no proxy; the spike's 15 ms included the proxy) |
| Fits half a core | Met by reading: 38% of one core at the worst second, 27% median. Not enforced by a limit |
| Fits 256 MB | Met: 168 MiB RSS at 1,000 streams. See the first odd thing below |
| Long run, no memory growth | Met for 2 hours at 500 streams (above). Days are not covered |

## Odd things found (reported, not fixed)

- **The relay's memory is higher than the spike's.** 168 MiB RSS at 2,000 sockets against the spike's 63 MiB, and about 100 to 110 MiB with only 40 sockets open (20 pair smoke run). So the fixed cost is about 100 MiB and the 256 MB container has about 88 MiB of room at 1,000 streams. The cause was not isolated; the likely one (assumed, not measured) is that the image runs the `.ts` source through Node's type stripper, which stays loaded, where the spike ran plain JS. Worth a decision if the container must shrink: build to JS, or size the container at 384 MB.
- **`GET /health` `eventLoopP99Ms` has a floor of about 20.** It reads the sampling timer's 20 ms period as lag (idle reads 20 to 22). `RELAY_UNHEALTHY_LAG_MS` is therefore effectively 20 ms lower than it says. Harmless at the default of 1,000 ms, but the lowest allowed setting (10 ms) would always answer 503. Fixed 2026-12-09: health now reports only the delay past the sampling period (`relay/src/event-loop-lag.ts`), and the load script reads it as is.
- The relay logs one `link-closed` line per socket close. At churn that is a lot of lines (6,000 in 2 hours at 500 pairs); production log volume scales with real reconnect rates.

## Not covered here

- TLS and a real proxy (the spike measured Traefik at about 120 KB a socket and CPU similar to the relay's own).
- Backend latency. The fake answers in under a millisecond; the relay held at most 1 call at once. A reconnect storm against the real Appwrite is a separate check (`findings/084-lean-relay-check.md`).
- Real phone networks (latency, drops, NAT timeouts) and runs of days.
- 1,000 streams for hours. The 2 hour run used 500 streams to leave the load script and the Mac some headroom; 1,000 streams ran for 10 minutes.

## What the production-sized run (owner step) should repeat

On the production-sized machine (8 cores, shared, 256 MB container limit as set for the relay), with the relay behind the real proxy and TLS, and a staging Appwrite project (never production):

1. Copy this repo (or just `relay/`) to a shell on that machine, `npm ci` in `relay/`, and run the same two commands as above from there, with the load processes on a second machine if one is available, so the load crosses the network. Note the script starts its own relay on loopback and has no flag to aim at an already running relay behind the proxy and TLS; the proxy and TLS part needs that flag added first (small change to `relay/scripts/load.ts`), so decide before the owner step.
2. Hold `--pairs 1000 --duration 30m` and read: sockets held, p95 and p99, relay and proxy CPU (`docker stats`), proxy memory, and the relay's memory against the 256 MB limit.
3. Then the long run `--pairs 500 --duration 4h --churn-pct-per-min 5 --jwt-seconds 300 --refresh-lead-seconds 60` and compare live heap after GC and RSS to the curve above (about 17 MiB and 155 MiB here).
4. Pass line: nothing lost, p95 under 15 ms, relay CPU under 50% of a core, RSS under 256 MB with margin, live heap flat.

Raw output (samples every 10 s and 30 s, `summary.json`) was written to the session scratch folder `load/run10` and `load/run2h`; the tables above are copied from them.

## Update 2026-12-09 (later): the fixed memory, and aiming the script at a running relay

### Verdict

**The type stripper is part of the fixed cost, not all of it, and it is not the reason the container is at risk. The image now runs compiled JavaScript; keep the 256 MB container.** The guess in "Odd things found" was half right: Node's type stripper (the WebAssembly compiler that strips types when `node src/main.ts` runs) stays loaded for the life of the process. It costs about 12 MiB of RSS in the container (8.5 MiB of it private memory) and about 29 MiB on this Mac. The rest of the "100 MiB" is Node itself and the Mac's way of counting.

### What was measured

All idle (no sockets), 6 to 90 s after start, same relay code (`ws` 8.21.2, Node 22.23.2 on this Mac, 22.23.5 in `node:22-alpine`, both arm64). RSS is the relay's own health figure (`rssMiB`).

| Run | RSS MiB | Notes |
|---|---|---|
| Mac, empty Node `http` server | 53 | bare `node -e` is 38 |
| Mac, one tiny `.ts` file | 62 | one tiny `.js` file: 39. A single `.ts` file loads the stripper: +23 |
| Mac, `http` + `ws` loaded | 69 | `ws` alone adds 16 |
| **Mac, relay as the Dockerfile ran it (`node src/main.ts`)** | **99** (98 to 99 in 3 runs) | the number the load report saw |
| Mac, the same with the load script's flags (`--expose-gc --import` probe) | 100 | the load script's own flags add nothing |
| **Mac, relay built to JS (`node dist/main.js`)** | **70** (3 runs) | same code, no stripper |
| Container, `.ts` source (old image) | 82 | `RssAnon` 22.9, `RssFile` 59.5 |
| **Container, built JS (new image)** | **68 to 70** | `RssAnon` 14.0, `RssFile` 55.6 |
| Container, bare `node:22-alpine` with an `http` server | 51 | |

Process breakdown on the Mac (`process.memoryUsage()` after a forced GC): `.ts` source has RSS 100.1, heap total 15.8, external 9.7; built JS has RSS 71.8, heap total 12.6, external 3.6. The extra 28 MiB is the stripper's WebAssembly instance and the large objects the loader keeps (a 3.5 MiB large-object heap space that the JS build does not have), mostly outside the V8 heap. Raw heap and idle behaviour of the relay itself are the same in both. Held steady for 90 s in the container: no decay, no growth.

So the load report's "100 to 110 MiB with 40 sockets" was `99` (stripper) plus a few MiB of sockets. The spike's 63 MiB matches a JS run (70 here, with the relay's own modules).

### Under load, in the container

The new load flag (below) was aimed at the real image over TLS: a Node TLS terminator on this Mac in front of the container (`docker run -m 256m`), a private CA passed with `NODE_EXTRA_CA_CERTS`, and the load script's fake Appwrite listening for the container. A run without the CA stopped at the health check, so the certificate is checked.

| Run (container limit 256 MB) | Sockets | RSS MiB | `RssAnon` MiB | Lost | p95 ms |
|---|---|---|---|---|---|
| JS image, 60 s | 500 | 83 to 89 (median 86) | 33 (cgroup sample) | 0 | 2.0 |
| `.ts` image, 60 s | 500 | 98 first, then 67 to 73 (median 70.5) | 35 (cgroup sample) | 0 | 6.5 (the machine was busier) |
| **JS image, 45 s steady** | **2,000 (1,000 streams, 11,200 frames a second)** | **98 to 103 (median 100)** | **43** | **0** | **3.1** (p99 4.0, max 212 with a Node proxy on the same busy Mac) |

- RSS in a container includes about 55 MiB of file-backed pages of the Node binary that the kernel drops under pressure (seen: the `.ts` container's RSS fell from 98 to 70 within 15 s of load starting, and a held-idle container fell to 37 to 47 when the VM reclaimed pages). Memory against the limit is therefore best read as `RssAnon` plus a share of that: 43 MiB private and 65.5 MiB in the cgroup at 1,000 streams. The two images are within the noise of each other under load (33 vs 35 MiB private at 500 sockets, single samples): the 8.5 MiB stripper cost is a fixed offset, not a per-socket one.
- `docker stats` read 47 MiB at 1,000 streams. It subtracts reclaimable cache. Use RSS or `RssAnon` for sizing, not that figure.
- Per-socket cost in the container: (43 - 14 MiB) / 2,000, about 15 KiB of private memory a socket. The Mac figure of about 34 KiB a socket (168 MiB at 2,000 sockets) includes the Mac's higher baseline and allocator behaviour; it is not the container's.

### Recommendation

- Keep 256 MB. At 1,000 streams the built image holds 100 MiB RSS (43 MiB private): well under half the limit, with room for the proxy's socket buffers to be budgeted elsewhere. 384 MB is not needed. If the container's memory is ever set tighter than 128 MB, size it from `RssAnon` plus the Node binary's 55 MiB, not from `docker stats`.
- The Dockerfile now compiles the relay with `tsc` in a build stage and runs `node dist/main.js`. That removes about 12 MiB (container) to 29 MiB (Mac) and also removes `ExperimentalWarning` handling from the start command. Dev runs (`npm start`, the verify harness, the load script's own relay) keep running the `.ts` source.
- The load script's own relay still runs the `.ts` source, so its RSS reads about 29 MiB above the image. For figures that match what ships, aim it at the container.

### Found on the way: the integration tip could not start the relay

`relay/src/server.ts` imported `./event-loop-lag` without `.ts` (commit 09ca0766). Node's type stripper does not add extensions, so `node src/main.ts`, which the image ran, failed with `ERR_MODULE_NOT_FOUND`; `tsc` and Vitest both resolve the bare name, so every check stayed green. Fixed, and `relay/src/__tests__/relay-process.test.ts` now starts the relay as its own Node process, from the source and from the build, and asks it for health. The 2026-12-09 load runs above came before that commit.

### Aiming the load script at a running relay (done)

`--relay-url wss://HOST/v1/relay` starts no relay and runs the same load against that address (details and the setup of the relay under test: `docs/RELAY.md`, "Aiming at a relay that is already running"). There is no default address, none is read from the environment, and nothing real is in the repo. The relay under test uses the load script's fake backend (`--fake-listen HOST:PORT`) instead of Appwrite, so the run needs no Appwrite project at all; session-check load on Appwrite stays a separate check. This changes step 1 of "What the production-sized run should repeat": start a second relay container from the production image and limits (never the production relay) pointed at the load machine, put it behind the real proxy and TLS, and run the script from a second machine with `--relay-url`. Only RSS is read from a remote relay (its health answer); take CPU from `docker stats`.

Checked here over TLS against the container above (200, 500 and 2,000 sockets): handshakes and frames work through the terminator, the certificate is verified, and a missing CA stops the run with a clear message.
