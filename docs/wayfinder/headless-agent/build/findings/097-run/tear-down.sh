#!/bin/bash
# 097 run tooling: stops what bring-up.sh started, by its own pids and container name.
D="$1"
[ -f "$D/driver.pid" ] && { touch "$D/stop"; sleep 8; kill "$(cat "$D/driver.pid")" 2>/dev/null; rm -f "$D/driver.pid"; }
[ -f "$D/relay.pid" ] && { kill "$(cat "$D/relay.pid")" 2>/dev/null; rm -f "$D/relay.pid"; }
docker --context orbstack rm -f push-097-relay-proxy >/dev/null 2>&1 || true
echo "stopped"
