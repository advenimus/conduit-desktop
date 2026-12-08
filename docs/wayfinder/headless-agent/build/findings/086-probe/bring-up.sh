#!/bin/bash
# PUSH SPIKE (throwaway): brings the whole phone setup back on this Mac, local stack only. The phone must
# be unlocked (devicectl launches the app). State and logs go to $SPIKE_DIR (default
# ~/.conduit-dev/push-spike, mode 700). Ends with a host asking one question and the phone paired to it.
set -euo pipefail
P="$(cd "$(dirname "$0")" && pwd)"
I=/Users/chris/orca/workspaces/conduit-desktop/headless-remote
D="${SPIKE_DIR:-$HOME/.conduit-dev/push-spike}"
PHONE=00008160-000C590222800036
APP=com.conduitapp.ios.dev
mkdir -p "$D" && chmod 700 "$D"
log() { echo "[$(date -u +%T)] $*"; }
listening() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

[ -f "$D/spike-key" ] || node "$P/console.mjs" key "$D/spike-key"
[ -f "$D/kept-user.json" ] || node "$P/kept-user.mjs" create "$D/kept-user.json"
if ! listening 8099; then nohup node "$P/log-server.mjs" "$D/probe.jsonl" > "$D/log-server.log" 2>&1 < /dev/null & echo $! > "$D/log-server.pid"; fi
if ! listening 8097; then
  (cd "$I/relay" && APPWRITE_ENDPOINT=http://localhost:8085/v1 APPWRITE_PROJECT_ID=conduit-dev RELAY_HOST=127.0.0.1 RELAY_PORT=8097 \
    exec nohup node --disable-warning=ExperimentalWarning src/main.ts > "$D/relay.log" 2>&1 < /dev/null) & echo $! > "$D/relay.pid"
fi
if ! docker --context orbstack ps --format '{{.Names}}' | grep -qx push-spike-relay-proxy; then
  docker --context orbstack run -d --name push-spike-relay-proxy --network appwrite \
    -l traefik.enable=true -l traefik.constraint-label-stack=appwrite -l traefik.docker.network=appwrite \
    -l 'traefik.http.routers.push_spike_relay.entrypoints=appwrite_web' \
    -l 'traefik.http.routers.push_spike_relay.rule=PathPrefix(`/v1/relay`)' \
    -l 'traefik.http.routers.push_spike_relay.priority=1000' \
    -l 'traefik.http.services.push_spike_relay.loadbalancer.server.port=8080' \
    alpine/socat TCP-LISTEN:8080,fork,reuseaddr TCP:host.docker.internal:8097 > /dev/null
fi
H="$D/host"
rm -rf "$H" && mkdir -p "$H/cmd"
(cd "$I" && SPIKE_USER_FILE="$D/kept-user.json" exec nohup node "$P/host-driver.mjs" "$H" > "$H/driver.log" 2>&1 < /dev/null) & echo $! > "$D/driver.pid"
until grep -q "host up" "$H/driver.log"; do sleep 2; done
log "host up"
echo qr > "$H/cmd/01"
until [ -f "$H/qr.txt" ]; do sleep 1; done
echo confirm > "$H/cmd/02"
EMAIL=$(python3 -c "import json;print(json.load(open('$D/kept-user.json'))['email'])")
PASS=$(python3 -c "import json;print(json.load(open('$D/kept-user.json'))['password'])")
ENV=$(python3 -c "import json,sys;print(json.dumps({'SPIKE_EMAIL':sys.argv[1],'SPIKE_PASSWORD':sys.argv[2],'SPIKE_PAIRING_QR':open(sys.argv[3]).read().strip()}))" "$EMAIL" "$PASS" "$H/qr.txt")
xcrun devicectl device process launch --terminate-existing --environment-variables "$ENV" --device $PHONE $APP > /dev/null
log "app launched; pairing"
until grep -q "paired\|confirm failed" "$H/driver.log"; do sleep 2; done
grep -q "confirm failed" "$H/driver.log" && { log "pairing failed; see $H/driver.log"; exit 1; }
echo ask > "$H/cmd/03"
until grep -q "asking: " "$H/driver.log"; do sleep 1; done
python3 -c "import json;print(json.load(open('$D/kept-user.json'))['id'])" > "$H/user-id"
if [ ! -f "$D/ticker.pid" ] || ! kill -0 "$(cat "$D/ticker.pid")" 2>/dev/null; then
  nohup node "$P/realtime-ticker.mjs" "$D/spike-key" "$(cat "$H/user-id")" 10 > "$D/ticker.log" 2>&1 < /dev/null & echo $! > "$D/ticker.pid"
fi
log "ready: phone paired, a question waits ($(grep -o 'asking: .*' "$H/driver.log" | tail -1))"
