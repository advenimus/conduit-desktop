#!/bin/bash
# iPad hands-on tooling (not shipped): one command per step of the three tests that need the owner at the
# iPad, ConduitiOSUITests/HandsOnLiveUITests in the iOS repo. Needs the iPad unlocked, cabled, with Auto-Lock
# set to Never, and the local stack up. Never touches the App Store app, only Conduit Dev.
# Usage: run.sh <up|scan|approve|approve-new-finger|bfu|lookups|down> [<device udid>]
set -u
STEP="${1:-}"
UDID="${2:-${IPAD_UDID:-00008122-000678410C98401C}}"
P="$(cd "$(dirname "$0")" && pwd)"
IOS="${CONDUIT_IOS_DIR:-/Users/chris/orca/workspaces/conduit-iOS-private/ipad-hands-on}"
D="${TMPDIR:-/tmp}"; D="${D%/}/ipad-hands-on"
DD="$D/derived"
DEV_APP=com.conduitapp.ios.dev
TEST_STOP_AFTER=60
. "$P/signals.sh"

usage() { echo "usage: run.sh <up|scan|approve|approve-new-finger|bfu|lookups|down> [<device udid>]"; exit 2; }

build() {
  ls "$DD"/Build/Products/*.xctestrun >/dev/null 2>&1 && return 0
  mkdir -p "$D"
  echo "building the UI tests for the iPad (once)"
  (cd "$IOS" && xcodebuild build-for-testing -project ConduitiOS.xcodeproj -scheme ConduitiOS -destination "id=$UDID" -allowProvisioningUpdates -derivedDataPath "$DD" > "$D/build.log" 2>&1) \
    || { echo "build failed: $D/build.log"; exit 1; }
}

need_run() { [ -f "$D/phone.env" ] || { echo "no run is up: run.sh up first"; exit 1; }; }

# After a test on a device xcodebuild may wait for an unlock, so a test that ended gets a minute, then its xcodebuild is stopped.
run_test() {
  local method="$1" log="$D/$1.log" xt
  need_run
  build
  xt=$(ls "$DD"/Build/Products/*.xctestrun | grep -v UnitTests | head -1)
  set -a; . "$D/phone.env"; set +a
  export TEST_RUNNER_CONDUIT_HANDS_ON=1
  rm -rf "$D/$method.xcresult"; : > "$log"
  (until grep -qE "Test Case .*(passed|failed|skipped)" "$log" 2>/dev/null; do sleep 5; done; sleep $TEST_STOP_AFTER; pkill -f "xcodebuild test-without-building .*HandsOnLiveUITests/$method") &
  local watcher=$!
  timeout 3300 xcodebuild test-without-building -xctestrun "$xt" -destination "id=$UDID" -only-testing:"ConduitiOSUITests/HandsOnLiveUITests/$method" -resultBundlePath "$D/$method.xcresult" 2>&1 | tee "$log" | signals
  kill "$watcher" 2>/dev/null
  grep -E "error:|Test Case.*(passed|failed|skipped)" "$log" | grep -v "exit code 0 but"
  echo "log and screenshots: $log, $D/$method.xcresult"
}

# The relay logs a lookup when it closes ("role":"lookup") or is refused ("reason":"lookup").
lookups() { local n; n=$(grep -cE '"role":"lookup"|"reason":"lookup"' "$D/relay.log" 2>/dev/null); echo "${n:-0}"; }

device_state() {
  xcrun devicectl list devices --json-output /dev/stdout 2>/dev/null \
    | jq -r --arg u "$UDID" '.result.devices[] | select(.hardwareProperties.udid == $u) | .connectionProperties.tunnelState' 2>/dev/null
}

bfu() {
  need_run
  rm -f "$D/want-push"
  echo "restarting the iPad"
  xcrun devicectl device reboot --device "$UDID" || { echo "the restart failed"; exit 1; }
  for _ in $(seq 1 60); do [ "$(device_state)" = "connected" ] || break; sleep 2; done
  [ "$(device_state)" = "connected" ] && { echo "the iPad did not go down: nothing was checked"; exit 1; }
  echo "waiting for the iPad to be listed again"
  for _ in $(seq 1 150); do [ "$(device_state)" = "connected" ] && break; sleep 4; done
  [ "$(device_state)" = "connected" ] || { echo "the iPad did not come back in 10 minutes"; exit 1; }
  local lock="" _t
  for _t in $(seq 1 30); do
    lock=$(xcrun devicectl device info lockState --device "$UDID" 2>&1) && break
    sleep 5
  done
  echo "$lock" | grep -q "unlockedSinceBoot: false" || { echo "the iPad is not before its first unlock (or its lock state could not be read): do not unlock it, run the step again"; echo "$lock" | tail -5; exit 1; }
  echo "the iPad is restarted and has not been unlocked: leave it alone"
  lookups > "$D/lookups-before"
  touch "$D/want-push"
  echo "asked the host for a needs-you push; relay lookups so far: $(cat "$D/lookups-before")"
  echo "OWNER: without unlocking, read the notification on the lock screen and press and hold it; say what each shows"
  echo "then run.sh lookups, and only after that let the owner unlock"
  echo "pass: the notification shows only its fixed text and the lookup count did not rise"
}

case "$STEP" in
  up)
    "$P/tear-down.sh" "$D" >/dev/null 2>&1
    mkdir -p "$D"
    find "$D" -mindepth 1 -maxdepth 1 ! -name derived ! -name build.log -exec rm -rf {} +
    build
    xcrun devicectl device uninstall app --device "$UDID" "$DEV_APP" >/dev/null 2>&1
    "$P/bring-up.sh" "$D" | tail -1
    ;;
  scan) run_test testA_ScanThePairingCodeWithTheCamera ;;
  approve) run_test testB_AlwaysAskAnswerIsSignedAfterTouchID ;;
  approve-new-finger) run_test testC_NewFingerprintStopsTouchIDSigning ;;
  bfu) bfu ;;
  lookups) echo "relay lookups: $(cat "$D/lookups-before" 2>/dev/null || echo "?") before the push, $(lookups) now ($D/relay.log)" ;;
  down)
    "$P/tear-down.sh" "$D"
    rm -f "$D/phone.env" "$D/handoff.json"
    ;;
  *) usage ;;
esac
