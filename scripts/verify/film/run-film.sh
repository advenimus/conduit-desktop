#!/bin/bash
# The 1.0 launch film with one simulator: the film host (film-host.mjs) and LaunchFilmUITests (iOS repo)
# run side by side; every recording lands in <out>. Usage: run-film.sh <iphone|ipad> <udid> <out>
# Env: CONDUIT_IOS_DIR (iOS checkout with LaunchFilmUITests), DD (its derived data, built for testing),
#      FILM_RELAY_URL (optional relay the notification extensions reach), WORK (scratch folder).
set -u
KIND="$1"; UDID="$2"; OUT="$3"
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
WORK="${WORK:-/tmp/claude-501/film/run-$KIND}"
rm -rf "$WORK"; mkdir -p "$WORK/scenes" "$OUT"; chmod 700 "$WORK"
XT=$(ls "$DD"/Build/Products/*.xctestrun | grep -v UnitTests | head -1)

xcrun simctl boot "$UDID" 2>/dev/null; xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl ui "$UDID" appearance dark
if [ "$KIND" = ipad ]; then
  xcrun simctl status_bar "$UDID" override --time 2026-12-19T09:41:00.000-05:00 --batteryState charged --batteryLevel 100 --wifiBars 3 --dataNetwork wifi
else
  xcrun simctl status_bar "$UDID" override --time 2026-12-19T09:41:00.000-05:00 --batteryState charged --batteryLevel 100 --cellularMode active --cellularBars 4 --wifiBars 3 --dataNetwork 5g
fi
xcrun simctl terminate "$UDID" com.conduitapp.ios >/dev/null 2>&1
xcrun simctl uninstall "$UDID" com.conduitapp.ios >/dev/null 2>&1
xcrun simctl keychain "$UDID" reset >/dev/null 2>&1

(cd "$REPO" && exec node "$HERE/film-host.mjs" "$WORK" > "$WORK/host.log" 2>&1 < /dev/null) &
HOST=$!
until [ -f "$WORK/ready" ] || ! kill -0 $HOST 2>/dev/null; do sleep 2; done
[ -f "$WORK/ready" ] || { echo "host failed: $WORK/host.log"; exit 1; }
cat > "$WORK/scenes/01-film.mjs" <<SCENE
import film from '$HERE/film-phone.mjs';
export default (t) => film(t, { udid: '$UDID', kind: '$KIND', out: '$OUT', desk: ${DESK:-true} });
SCENE
until [ -f "$WORK/handoff.json" ] || [ -f "$WORK/scenes/01-film.failed" ]; do sleep 2; done
[ -f "$WORK/handoff.json" ] || { echo "scene failed"; cat "$WORK/scenes/01-film.failed"; touch "$WORK/stop"; wait $HOST; exit 1; }

export TEST_RUNNER_CONDUIT_FILM_HANDOFF="$WORK/handoff.json" TEST_RUNNER_CONDUIT_EVIDENCE_DIR="$OUT/.evidence-$KIND"
mkdir -p "$OUT/.evidence-$KIND"
LOG="$WORK/xcodebuild.log"
xcodebuild test-without-building -xctestrun "$XT" -destination "id=$UDID" -only-testing:ConduitiOSUITests/LaunchFilmUITests -resultBundlePath "$WORK/result.xcresult" > "$LOG" 2>&1 &
XB=$!
(until grep -qE "Test Suite '(Selected tests|All tests)' (passed|failed)" "$LOG" 2>/dev/null; do kill -0 $XB 2>/dev/null || exit 0; sleep 5; done; sleep 90; kill $XB 2>/dev/null) >/dev/null 2>&1 &
START=$(date +%s)
while kill -0 $XB 2>/dev/null; do
  [ $(( $(date +%s) - START )) -gt 3600 ] && { echo "timed out"; kill $XB; }
  sleep 5
done
grep -E "Test Case .*(passed|failed)|error:" "$LOG" | head -20
until [ -f "$WORK/scenes/01-film.done" ] || [ -f "$WORK/scenes/01-film.failed" ] || ! kill -0 $HOST 2>/dev/null; do [ -f "$WORK/step" ] && echo finished > "$WORK/step"; sleep 2; done
touch "$WORK/stop"
for _ in $(seq 1 60); do kill -0 $HOST 2>/dev/null || break; sleep 1; done
kill $HOST 2>/dev/null
xcrun simctl status_bar "$UDID" clear
xcrun simctl shutdown "$UDID"
echo "done: $OUT (work $WORK)"
