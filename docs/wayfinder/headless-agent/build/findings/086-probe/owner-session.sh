#!/bin/bash
# PUSH SPIKE (throwaway): the owner's locked-phone run, after bring-up.sh. Waits for the phone to lock,
# sends pushes (Appwrite and direct with mutable-content), waits for the owner's press and hold,
# answers the question at the host, then sends one more push. Every step is logged with its time.
P="$(cd "$(dirname "$0")" && pwd)"
D="${SPIKE_DIR:-$HOME/.conduit-dev/push-spike}"
H="$D/host"
L="$D/probe.jsonl"
TOKEN=$(grep '"device token"' "$L" | tail -1 | python3 -c "import json,sys;print(json.loads(sys.stdin.read())['token'])")
U=$(cat "$H/user-id")
R=$(python3 -c "import json;print(json.load(open('$H/state.json'))['questions'][-1]['requestId'])")
log() { echo "[$(date -u +%T)] $*"; }
count() { grep -c "$1" "$L"; }
log "waiting for the phone to lock; question $R"
base=$(count '"protected data going')
until [ "$(count '"protected data going')" -gt "$base" ]; do sleep 2; done
log "phone locked"
sleep 30
log "appwrite push (needs)"; node "$P/send-appwrite-push.mjs" "$D/spike-key" "$U" needs "$R"
sleep 30
log "direct push with mutable-content"; node "$P/send-apns-direct.mjs" "$TOKEN" "$R"
sleep 30
log "appwrite push (replied)"; node "$P/send-appwrite-push.mjs" "$D/spike-key" "$U" replied
log "waiting for press and hold"
base=$(grep '"content"' "$L" | grep -c '"fetched"')
until [ "$(grep '"content"' "$L" | grep -c '"fetched"')" -gt "$base" ]; do sleep 2; done
log "press and hold fetched; answering at the host"
echo answer > "$H/cmd/90"
sleep 8
log "direct push after the answer"; node "$P/send-apns-direct.mjs" "$TOKEN" "$R"
log "waiting for unlock"
base=$(count '"protected data back')
until [ "$(count '"protected data back')" -gt "$base" ]; do sleep 2; done
log "phone unlocked"
