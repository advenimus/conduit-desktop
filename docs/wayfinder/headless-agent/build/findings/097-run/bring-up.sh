#!/bin/bash
# 097 run tooling (not shipped): the relay a phone or simulator reaches through the local stack's proxy
# at <Mac>.local:8085/v1/relay, with the lookup key, then the host driver. Local stack only.
# Usage: bring-up.sh <dir> [<simulator udid> | phone]
set -euo pipefail
P="$(cd "$(dirname "$0")" && pwd)"
R="$(cd "$P/../../../../../.." && pwd)"
D="$1"; T="${2:-phone}"
mkdir -p "$D" && chmod 700 "$D"
ENV="/Volumes/SSD Storage/.conduit-dev/appwrite/conduit-dev.env"
[ -f "$ENV" ] || ENV="$HOME/.conduit-dev/appwrite/conduit-dev.env"
KEY=$(grep '^CONDUIT_LOOKUP_SIGNING_KEY=' "$ENV" | cut -d= -f2-)
PUB=$(node -e "const c=require('crypto');console.log(c.createPublicKey(c.createPrivateKey({key:Buffer.from(process.argv[1],'base64'),format:'der',type:'pkcs8'})).export({format:'jwk'}).x)" "$KEY")
if ! lsof -nP -iTCP:8097 -sTCP:LISTEN >/dev/null 2>&1; then
  (cd "$R/relay" && APPWRITE_ENDPOINT=http://localhost:8085/v1 APPWRITE_PROJECT_ID=conduit-dev RELAY_HOST=127.0.0.1 RELAY_PORT=8097 RELAY_LOOKUP_PUBLIC_KEY="$PUB" \
    exec nohup node --disable-warning=ExperimentalWarning src/main.ts > "$D/relay.log" 2>&1 < /dev/null) & echo $! > "$D/relay.pid"
fi
if ! docker --context orbstack ps --format '{{.Names}}' | grep -qx push-097-relay-proxy; then
  docker --context orbstack run -d --name push-097-relay-proxy --network appwrite \
    -l traefik.enable=true -l traefik.constraint-label-stack=appwrite -l traefik.docker.network=appwrite \
    -l 'traefik.http.routers.push_097_relay.entrypoints=appwrite_web' \
    -l 'traefik.http.routers.push_097_relay.rule=PathPrefix(`/v1/relay`)' \
    -l 'traefik.http.routers.push_097_relay.priority=1000' \
    -l 'traefik.http.services.push_097_relay.loadbalancer.server.port=8080' \
    alpine/socat TCP-LISTEN:8080,fork,reuseaddr TCP:host.docker.internal:8097 > /dev/null
fi
(cd "$R" && exec nohup node "$P/host-driver.mjs" "$D" "$T" > "$D/driver.log" 2>&1 < /dev/null) & echo $! > "$D/driver.pid"
until [ -f "$D/handoff.json" ] || ! kill -0 "$(cat "$D/driver.pid")" 2>/dev/null; do sleep 2; done
[ -f "$D/handoff.json" ] && echo "ready: $D/handoff.json" || { echo "driver ended; see $D/driver.log"; exit 1; }
