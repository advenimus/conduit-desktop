# Relay speed spike

Type: task
Status: resolved
Blocked by: none

## Question

AFK task. On the local Appwrite stack (`docs/LOCAL_APPWRITE.md`), run the spike proposed in the Phone to desktop relay research. Measure real latency and limits for batched row writes plus Realtime between two clients: write-to-delivery time at 1 and 2 rows per second, order inversions, and function call p95 under about 50 simultaneous streams.

Say whether rows plus Realtime is good enough, or whether the small WebSocket relay is needed. The research's gate was p95 delivery over about 1 s, or function calls degrading. Spike code is throwaway, on its own local branch, never pushed.

## Answer

Run on 2026-12-02 on this Mac, against the local Appwrite 2.3.0 stack only (`http://localhost:8085/v1`, project `conduit-dev`). Production was never contacted. Throwaway scripts and raw results live outside the repo in the session scratch folder `relay-spike/` (`common.mjs`, `writer.mjs`, `subscriber.mjs`, `run.mjs`, `many.mjs`, `bench.mjs`, `size.mjs`, `cleanup.mjs`, and `results/*.json`). No spike branch was made, since no spike code entered the repo. Nothing was committed or pushed.

### Verdict

**Rows plus Realtime is fast enough, but the write path through the `api` function does not hold up under load. By the research's own gate, plan the small WebSocket relay for the live stream.**

- Gate (a), p95 delivery over about 1 s: **passed**. Through the `api` function, p95 was 155 to 336 ms at 1 and 2 writes per second.
- Gate (c), function calls degrading under about 50 streams: **failed**. 50 streams at 0.2 writes per second each (10 calls per second in total) worked, with p95 520 ms. At 25 calls per second in total, 91% of calls failed (503s, `XX000`, 30 s timeouts). The stack needed about 4 minutes to drain afterwards.
- One caveat could change this. No relay RPC exists yet, so the function test used `vault_session_heartbeat`, the closest existing write that fires Realtime. It is heavier than a purpose-built `relay_send` would be (see "What was not measured").

Recommendation:

- Carry live chat chunks over the small WebSocket relay (option B).
- Keep rows plus Realtime for low-rate, durable messages: approval requests and responses, turn done, the offline queue.
- If rows carry chunks at all (v1 or fallback), batch every **1000 ms**. Send the first chunk at once, and keep **at most one write in flight per stream**: send the next batch only after the last one returns, and merge what built up meanwhile.
- If the team wants to avoid the relay, first spike a lean `relay_send` RPC (one guard, one insert) at 50 streams on a server sized like production. Rows can stay only if that holds.

### What was repaired first

The stack would not start: `docker compose up -d` failed because the external `runtimes` network was missing. The Mailpit container was also gone. Copied exactly from `appwrite/scripts/setup-local.ts` (`configure`) and `scripts/verify/lib/appwrite-stack.mjs`, all on the OrbStack context:

1. `docker network create runtimes`
2. `docker compose up -d` in the stack folder
3. `docker run -d --name conduit-appwrite-mailpit --restart unless-stopped --network appwrite -p 8025:8025 axllent/mailpit:v1.27` (this pulled the `v1.27` image; only `latest` was cached)

No volume was touched. No setup, reset or redeploy was run. Every image compose needed was already cached. The function's runtime container started on first call without trouble. The stack was left running.

### Setup

- Two Node 22 processes (arm64): a writer ("phone") and a subscriber ("host"). Each spike user signed in as itself with a server-made session. Plain `fetch` was used for writes, and Node's built-in `WebSocket` with the same protocol as `electron/services/backend/realtime-socket.ts` for Realtime. Both processes ran on the same machine, so latency is measured with one clock.
- Payloads were opaque random base64 of about 1 KB and 16 KB. The writer is open loop: it fires on schedule and does not wait for the previous write.
- **Direct path:** a scratch table `spike_relay_tmp` in local `conduit-dev` (`stream`, `seq`, `sent_ms`, longtext `payload`, row security, users may create). The user created rows with their own session. The subscriber watched `tablesdb.conduit.tables.spike_relay_tmp.rows` filtered by `stream`.
- **Function path:** no existing table can carry 1 to 16 KB through the `api` function with Realtime. `personal_vault_sessions.flags` is capped at 256 chars. So each write called `vault_session_heartbeat` as the user, with `p_flags: {s: seq}` to tag it and the payload as an extra ignored `p_pad` argument, which tests body transport. The subscriber watched `personal_vault_sessions` filtered by `device_id`.
- Write-to-delivery means the time from just before the write is sent until the Realtime event arrives.

### Results

Single stream, 2 minutes per row:

| Path | Payload | Rate | Writes OK | Delivery p50 / p95 / max (ms) | Order inversions | Lost |
|---|---|---|---|---|---|---|
| direct | 1 KB | 1/s | 120/120 | 11 / 19 / 31 | 0 | 0 |
| direct | 1 KB | 2/s | 240/240 | 11 / 21 / 33 | 0 | 0 |
| direct | 1 KB | 5/s | 290/600 (310 got 429) | 11 / 19 / 38 | 0 | 0 |
| direct | 16 KB | 1/s | 120/120 | 14 / 33 / 86 | 0 | 0 |
| direct | 16 KB | 2/s | 240/240 | 13 / 23 / 47 | 0 | 0 |
| direct | 16 KB | 5/s | 336/600 (264 got 429) | 13 / 23 / 44 | 0 | 0 |
| api function | 1 KB | 1/s | 120/120 | 101 / 155 / 177 | 0 | 0 |
| api function | 1 KB | 2/s | 240/240 | 153 / 255 / 439 | 0 | 0 |
| api function | 1 KB | 5/s | 23/600 | 1112 / 23005 / 25670 | 4 | 575 not written |
| api function | 16 KB | 1/s | 120/120 | 223 / 336 / 430 | 0 | 0 |
| api function | 16 KB | 2/s | 240/240 | 229 / 310 / 366 | 0 | 0 |
| api function | 16 KB | 5/s | 15/600 | collapsed (calls timed out at about 30 s) | 8 | 585 not written |

At 5 per second, one user's function calls (about 100 to 250 ms each) overlap. They then fight over the same per-user guard (`vault-acct:<uid>`), retry (`40001`), queue up, and time out at about 29 s (`500`). Calls sent one after another, never overlapping, all succeeded (bench below). Every row that was written arrived exactly once. Order inversions showed up only in the collapsed runs.

Many streams at once (one test user per stream, 1 KB, 60 s):

| Path | Streams x rate | Total per s | OK | Call p50 / p95 (ms) | Delivery p50 / p95 / max (ms) |
|---|---|---|---|---|---|
| api function | 50 x 0.2/s | 10 | 600/600 | 211 / 520 | 204 / 575 / 1113 |
| api function | 50 x 0.5/s | 25 | 129/1500 | 7734 / 26322 | collapsed |
| api function | 50 x 1/s | 50 | 51/3000 | 9729 / 26996 | collapsed |
| direct | 50 x 2/s | 100 | 6000/6000 | 12 / 48 | 13 / 360 / 943 |

During overload the `appwrite` API container sat at about 110 to 140% CPU. Each guarded function write makes many internal API calls (reads, a transaction, and a new `guards` row), so the API container, not Realtime, is the bottleneck. Why it stops at about 1.4 cores on an 18-core Mac was not looked into.

Call cost, 100 sequential calls each, no overlap:

| Call | Round trip p50 / p95 (ms) | Execution time p50 (ms) |
|---|---|---|
| api function, read (`select` own `user_profiles` row) | 21 / 32 | 14 |
| api function, `vault_session_heartbeat`, no padding | 136 / 174 | 127 |
| api function, `vault_session_heartbeat`, 16 KB padding | 125 / 173 | 115 |
| direct row create, 1 KB | 10 / 17 | n/a |
| direct row create, 16 KB | 12 / 22 | n/a |

The function's own overhead is small (about 15 to 20 ms). The cost is the guarded write logic, about 100+ ms. Payload size barely matters at 16 KB. The function runs with 16 KB took about 220 ms against about 100 ms with 1 KB. The bench shows padding is not the cause. Growth in this user's `guards` rows over the run is a guess **[A]**, not checked.

Drop and recover (direct path, 2/s, 90 s, subscriber closed at 30 s for 10 s, then reopened and read rows with `seq` above the last unbroken one):

| Payload | Missed while down | Recovered by re-read | Lost | Duplicates | Re-read time |
|---|---|---|---|---|---|
| 1 KB | 20 | 20 | 0 | 0 | 28 ms |
| 16 KB | 20 | 20 | 0 | 0 | 13 ms |

Sequence number plus re-read after reconnect recovered everything.

**A subscription is not live right away.** With 50 sockets opening together, the first 1 to 4 writes of each stream (about the first 2 s after `subscribe` was sent) produced no event: 47 of 600 and 89 of 6000. Every later write arrived. The single-stream runs waited 1 s after subscribing and missed nothing. So: run the re-read after the subscription is live, not just after `open`, or run it twice. This counts against "Realtime alone".

Largest payload (direct row create, one each, Realtime delivery checked):

| Payload | Result | Delivery (ms) | Event size |
|---|---|---|---|
| 32 KB to 256 KB | OK | 22 to 28 | payload + about 5 KB |
| 1 MB | OK | 83 | 1.07 MB |
| 4 MB | OK | 270 | 4.3 MB |
| 8 MB | OK | 501 | 8.5 MB |
| 16 MB | 502 (refused) | none | none |

- The server refuses any request body over 12 MB (`package_max_length 12582912` in the `appwrite` log). Function bodies were fine up to 8 MB (about 1.2 s), and 12 MB was refused.
- Each Realtime event carries about 4.6 KB of fixed overhead on top of the payload (1 KB payload gave a 5.6 KB event; 16 KB gave 21 KB).
- Practical limit: keep frames at or under 64 KB. Nothing in the local stack caps outgoing event size up to 8 MB, but big frames cost time on every hop.

Rate limits hit:

- **Direct row creates: 120 per minute per user (HTTP 429, `general_rate_limit_exceeded`).** That caps a direct writer at 2 per second, matching the research's reading of the 2.3.0 source. Abuse checks are on in this stack (`_APP_OPTIONS_ABUSE=enabled`).
- **Function executions: no 429 seen at any rate.** The limit there is server capacity, as shown above.

### What was not measured

- The real relay write. No `relay_send` RPC exists, and the schema and function were off limits. `vault_session_heartbeat` is a stand-in that is probably heavier. A lean RPC might hold more load. Not measured.
- Real networks. Everything ran on localhost, so these numbers flatter the result. A phone on cellular adds about 50 to 300 ms per hop **[A]**, plus TLS and the trip to the server. Production server size, CPU and worker settings differ from this Mac, so the 10 to 25 calls per second limit does not carry over as a number. Only the shape does: guarded function writes are the bottleneck.
- The production Appwrite version and its rate-limit settings.
- iOS SDK Realtime through background and foreground cycles, and APNs sandbox pushes (research items (d) and (e)).
- A closed-loop writer at 5 per second (wait for each ack). The sequential bench suggests about 7 guarded calls per second per stream at most.
- Realtime fan-out with many subscribers per user, and long runs (over 2 minutes).
- Direct writes skip the `api` rules, so they are not an allowed design. They were measured only to split function cost from Realtime cost.

### Cleanup

Deleted:

- The `spike_relay_tmp` table.
- All 51 test users (`spike-relay-*`). Their sessions and profiles went with them, and a check found 0 left.
- The 109 `personal_vault_owners` rows from spike leases. These were deleted first, because deleting a user only clears `owner_id`.
- All 2,666 `guards` rows the spike wrote. A check found 0 rows created since the spike began in `guards`, `personal_vault_sessions` or `personal_vault_owners`.

Left in place:

- Appwrite's execution log entries for the `api` function. These are not table rows.
- The local stack, still running.
