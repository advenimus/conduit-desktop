#!/bin/bash
# PUSH SPIKE (throwaway): the Mac side of PushSpikeNotificationUITests. Makes a question wait at the host,
# sends one Appwrite push once the phone app has cleared its notifications, and answers the question at
# the host as soon as press and hold has fetched it.
P="$(cd "$(dirname "$0")" && pwd)"
D="${SPIKE_DIR:-$HOME/.conduit-dev/push-spike}"
H="$D/host"; L="$D/probe.jsonl"
log() { echo "[$(date -u +%T)] $*"; }
since() { python3 - "$L" "$1" "$2" <<'PY'
import json,sys
L,t0,what=sys.argv[1],int(sys.argv[2]),sys.argv[3]
n=0
for l in open(L):
    e=json.loads(l)
    if e['atMs']<t0: continue
    if what=='cleared' and e['event']=='notifications cleared': n+=1
    if what=='fetched' and e['source']=='content' and e['event']=='fetched' and e.get('questions',0)>0: n+=1
print(n)
PY
}
asked=$(grep -c "asking: " "$H/driver.log")
echo ask > "$H/cmd/a$(date +%s)"
until [ "$(grep -c "asking: " "$H/driver.log")" -gt "$asked" ]; do sleep 1; done
R=$(grep -o 'asking: .*' "$H/driver.log" | tail -1 | cut -d' ' -f2)
log "question waits: $R"
T0=$(( $(date +%s) * 1000 ))
until [ "$(since $T0 cleared)" -gt 0 ]; do sleep 1; done
sleep 6
log "phone cleared its notifications; sending the push"
node "$P/send-appwrite-push.mjs" "$D/spike-key" "$(cat "$H/user-id")" needs "$R"
until [ "$(since $T0 fetched)" -gt 0 ]; do sleep 1; done
log "press and hold fetched the question; answering at the host"
echo answer > "$H/cmd/b$(date +%s)"
until grep -q "answered at host: $R" "$H/driver.log"; do sleep 1; done
log "answered"
