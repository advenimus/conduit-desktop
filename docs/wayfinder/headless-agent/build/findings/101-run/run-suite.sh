#!/bin/bash
# 101 run tooling (not shipped): one iOS live UI suite end to end on a booted simulator. Builds the UI
# tests once (kept in $RUN_DIR/derived), starts the suite's desktop host driver, runs the test class
# with the handoff, then stops the driver. Each run starts from a clean app: uninstalled, and the
# simulator's keychain reset (pairings live there), so use a simulator made for this.
# Suites: pairing, chats, approval, states, rewind, columns, chatlist, push (push uses ../097-run's driver, with
# the lock-screen test opted in).
# Usage: run-suite.sh <suite> <simulator udid>
# Env: CONDUIT_IOS_DIR (the iOS checkout), RUN_DIR (work folder), REBUILD=1 (build the tests again),
#      LIVE_LOCK (a folder to hold, made with mkdir, while the suite runs).
set -u
SUITE="$1"; UDID="$2"
P="$(cd "$(dirname "$0")" && pwd)"
R="$(cd "$P/../../../../../.." && pwd)"
IOS="${CONDUIT_IOS_DIR:-/Users/chris/orca/workspaces/conduit-iOS-private/headless-remote}"
OUT="${RUN_DIR:-${TMPDIR:-/tmp}/101-live}"
DD="$OUT/derived"
BUNDLE=com.conduitapp.ios
case "$SUITE" in
  pairing) CLASS=PairingLiveUITests; KEY=PAIRING ;;
  chats) CLASS=ChatsLiveUITests; KEY=CHATS ;;
  approval) CLASS=ApprovalLiveUITests; KEY=APPROVAL ;;
  states) CLASS=HostStatesLiveUITests; KEY=STATES ;;
  rewind) CLASS=ChatsRewindScheduledLiveUITests; KEY=REWIND ;;
  columns) CLASS=ChatsColumnsLiveUITests; KEY=COLUMNS ;;
  chatlist) CLASS=ChatListLiveUITests; KEY=CHATLIST ;;
  push) CLASS=PushLiveUITests; KEY=PUSH ;;
  *) echo "unknown suite: $SUITE"; exit 2 ;;
esac
NAME="$(xcrun simctl list devices | grep "$UDID" | sed -E 's/^ *(.*) \(.*\) \(.*$/\1/')"
D="$OUT/$SUITE-$UDID"
mkdir -p "$OUT"

if [ ! -d "$DD/Build/Products" ] || [ "${REBUILD:-0}" = 1 ]; then
  echo "building the UI tests from $IOS"
  (cd "$IOS" && xcodebuild build-for-testing -project ConduitiOS.xcodeproj -scheme ConduitiOS -destination "platform=iOS Simulator,id=$UDID" ARCHS=arm64 -derivedDataPath "$DD" > "$OUT/build.log" 2>&1) || { echo "build failed: $OUT/build.log"; exit 1; }
fi
XT=$(ls "$DD"/Build/Products/*.xctestrun | grep -v UnitTests | head -1)

if [ -n "${LIVE_LOCK:-}" ]; then
  until mkdir "$LIVE_LOCK" 2>/dev/null; do echo "waiting for $LIVE_LOCK"; sleep 30; done
fi
DRIVER=""
cleanup() {
  touch "$D/stop" 2>/dev/null
  if [ "$SUITE" = push ]; then
    "$R/docs/wayfinder/headless-agent/build/findings/097-run/tear-down.sh" "$D" >/dev/null
  elif [ -n "$DRIVER" ]; then
    for _ in $(seq 1 60); do kill -0 "$DRIVER" 2>/dev/null || break; sleep 1; done
    kill "$DRIVER" 2>/dev/null
  fi
  [ -n "${LIVE_LOCK:-}" ] && rmdir "$LIVE_LOCK" 2>/dev/null
}
trap cleanup EXIT

rm -rf "$D"; mkdir -p "$D/evidence"; chmod 700 "$D"
xcrun simctl bootstatus "$UDID" -b >/dev/null || { echo "the simulator does not boot"; exit 1; }
xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1
xcrun simctl uninstall "$UDID" "$BUNDLE" >/dev/null 2>&1
xcrun simctl keychain "$UDID" reset >/dev/null 2>&1
xcrun simctl bootstatus "$UDID" -b >/dev/null
START=$(date +%s)
if [ "$SUITE" = push ]; then
  "$R/docs/wayfinder/headless-agent/build/findings/097-run/bring-up.sh" "$D" "$UDID" | tail -1
  export TEST_RUNNER_CONDUIT_PUSH_LOCK=1
else
  (cd "$R" && exec node "$P/host-driver.mjs" "$SUITE" "$D" "$UDID" > "$D/driver.log" 2>&1 < /dev/null) &
  DRIVER=$!
  until [ -f "$D/handoff.json" ] || ! kill -0 "$DRIVER" 2>/dev/null; do sleep 2; done
fi
[ -f "$D/handoff.json" ] || { echo "the driver ended before its handoff; see $D/driver.log"; exit 1; }

export "TEST_RUNNER_CONDUIT_${KEY}_HANDOFF=$D/handoff.json" TEST_RUNNER_CONDUIT_EVIDENCE_DIR="$D/evidence"
LOG="$D/xcodebuild.log"
xcodebuild test-without-building -xctestrun "$XT" -destination "id=$UDID" -only-testing:"ConduitiOSUITests/$CLASS" -resultBundlePath "$D/result.xcresult" > "$LOG" 2>&1 &
XB=$!
# xcodebuild can hang after the tests end: stop it four minutes after the last test finished.
(until grep -qE "Test Suite '(Selected tests|All tests)' (passed|failed)" "$LOG" 2>/dev/null; do kill -0 $XB 2>/dev/null || exit 0; sleep 5; done
 sleep 240; kill $XB 2>/dev/null) > /dev/null 2>&1 &
WATCH=$!
TIMEOUT=$((40 * 60))
while kill -0 $XB 2>/dev/null; do
  [ $(( $(date +%s) - START )) -gt $TIMEOUT ] && { echo "timed out after $TIMEOUT s"; kill $XB; }
  sleep 5
done
wait $XB; CODE=$?
kill $WATCH 2>/dev/null
SECS=$(( $(date +%s) - START ))
grep -E "Test Case .*(passed|failed|skipped)|error:" "$LOG" | grep -v "exit code 0 but"
PASSED=$(grep -cE "Test Case .* passed" "$LOG"); FAILED=$(grep -cE "Test Case .* failed" "$LOG"); SKIPPED=$(grep -cE "Test Case .* skipped" "$LOG")
echo "RESULT $SUITE on $NAME: $PASSED passed, $FAILED failed, $SKIPPED skipped in ${SECS}s (xcodebuild $CODE); logs in $D"
[ "$FAILED" = 0 ] && [ "$PASSED" -gt 0 ] && [ "$SKIPPED" = 0 ]
