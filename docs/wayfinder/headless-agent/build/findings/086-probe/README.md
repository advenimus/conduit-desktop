# 086 probe scripts (throwaway)

Throwaway tools of the push spike ([086-push-on-ios.md](../086-push-on-ios.md)). Local stack only; none of
this ships. Run from the integration checkout's harness, as the build brief asks.

| File | What it does |
|---|---|
| `console.mjs` | Console calls on the local stack: adds the phone Debug build's Apple platform (`com.conduitapp.ios.dev`), makes and drops a messaging-scoped API key `push-spike` |
| `apns-provider.mjs` | Files the owner's APNs auth key (`~/.config/conduit-dev/apns/AuthKey_<id>.p8`) as the local stack's APNs sandbox provider `apns-sandbox`, topic `com.conduitapp.ios.dev` |
| `log-server.mjs` | Takes the phone probe's reports on port 8099 and writes them to a JSONL file |
| `host-driver.mjs`, `host-commands.mjs` | A real desktop host (live harness), signed in to a pro test user, on a relay at `ws://127.0.0.1:8097/v1/relay`; commands dropped as files: `qr`, `confirm`, `reset`, `ask`, `answer`, `shot`, `stop` |
| `send-appwrite-push.mjs` | One push through Appwrite Messaging to every push target of a user, with one of the three fixed texts |
| `send-apns-direct.mjs` | One push straight to the APNs sandbox with `mutable-content`, so the notification service extension runs |
| `kept-user.mjs` | One pro account the phone stays signed in to across runs (`push-spike-device@conduit.local`) |
| `bring-up.sh`, `tear-down.sh` | Start and stop all of the above, pair the phone and make a question wait; state in `~/.conduit-dev/push-spike/` |
| `owner-session.sh` | The manual locked-phone run (waits for the lock, sends pushes, answers at the host) |
| `auto-notify.sh` | The Mac side of the device UI test `PushSpikeNotificationUITests`: one push once the phone cleared its notifications, then the answer at the host once press and hold fetched |
| `realtime-ticker.mjs` | Changes a user's prefs every few seconds, so the phone's Realtime probe sees numbered events |

The phone reaches the relay through the local stack's proxy: a `socat` container (`push-spike-relay-proxy`)
on the `appwrite` network with Traefik labels for ``PathPrefix(`/v1/relay`)``, forwarding to the relay on
the Mac's port 8097. The relay runs as `node relay/src/main.ts` from the integration checkout with
`RELAY_PORT=8097`.

On the phone side the probe lives in the iOS branch `build/086-push-spike`: `ConduitiOS/Probe/PushSpikeProbe.swift`,
`ConduitNotificationShared/SpikeProbeLog.swift`, the `SpikeSharedSession` part of
`ConduitNotificationShared/ExtensionAccount.swift`, the debug-paste prefill in `PairingScanView.swift`, and
`ConduitiOSUITests/PushSpikeDeviceUITests.swift`. All marked `PUSH SPIKE (throwaway)`.
