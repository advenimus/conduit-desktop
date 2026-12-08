#!/bin/bash
# PUSH SPIKE (throwaway): stops what bring-up.sh started. With --all also drops the spike's API key and
# the kept account (the APNs provider and the phone's Debug app stay).
P="$(cd "$(dirname "$0")" && pwd)"
D="${SPIKE_DIR:-$HOME/.conduit-dev/push-spike}"
if [ -f "$D/driver.pid" ] && kill -0 "$(cat "$D/driver.pid")" 2>/dev/null; then
  echo stop > "$D/host/cmd/99-stop"
  for _ in $(seq 60); do kill -0 "$(cat "$D/driver.pid")" 2>/dev/null || break; sleep 1; done
fi
for p in owner-session ticker relay log-server driver; do
  [ -f "$D/$p.pid" ] && kill "$(cat "$D/$p.pid")" 2>/dev/null; rm -f "$D/$p.pid"
done
docker --context orbstack rm -f push-spike-relay-proxy > /dev/null 2>&1
if [ "${1:-}" = "--all" ]; then
  [ -f "$D/kept-user.json" ] && node "$P/kept-user.mjs" delete "$D/kept-user.json"
  [ -f "$D/spike-key" ] && node "$P/console.mjs" drop-key "$D/spike-key"
fi
echo "torn down"
