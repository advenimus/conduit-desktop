#!/bin/bash
# iPad hands-on tooling: stops what bring-up.sh started, by its own pids and container name.
D="$1"
if [ -f "$D/driver.pid" ]; then
  touch "$D/stop"
  for _ in $(seq 1 30); do kill -0 "$(cat "$D/driver.pid")" 2>/dev/null || break; sleep 1; done
  kill "$(cat "$D/driver.pid")" 2>/dev/null
  rm -f "$D/driver.pid"
fi
[ -f "$D/relay.pid" ] && { kill "$(cat "$D/relay.pid")" 2>/dev/null; rm -f "$D/relay.pid"; }
docker --context orbstack rm -f ipad-hands-on-relay-proxy >/dev/null 2>&1 || true
echo "stopped"
