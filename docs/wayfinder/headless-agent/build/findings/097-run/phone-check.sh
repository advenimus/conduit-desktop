#!/bin/bash
# 097 run tooling: the whole push check on the owner's iPhone or iPad in one command, ending with the
# lock-screen test, which leaves the device locked. Needs it unlocked, cabled or on the Mac's network,
# with Conduit Dev allowed to be reinstalled, Settings > Notifications > Show Previews set to Always (a
# reinstall resets the app's own setting; with When Unlocked the lock screen hides the text), and the
# local stack up. The test cannot reach this Mac's files, so each step it asks the driver for goes as a
# "conduit-signal <name>" line in its xcodebuild log, which this script turns into the driver's file
# <run>/<name>. xcodebuild waits for a locked device to be unlocked after the lock test ends, so a test
# that has ended gets 60 s before its xcodebuild is stopped.
# Usage: phone-check.sh [<device udid>]   (default: the owner's iPhone)
set -u
PHONE="${1:-00008160-000C590222800036}"
P="$(cd "$(dirname "$0")" && pwd)"
R="$(cd "$P/../../../../../.." && pwd)"
IOS="${CONDUIT_IOS_DIR:-/Users/chris/orca/workspaces/conduit-iOS-private/headless-remote}"
D="${TMPDIR:-/tmp}/097-phone-check"
DD="$D/derived"
xcrun devicectl device info lockState --device "$PHONE" 2>&1 | grep -q "passcodeRequired: false" || { echo "unlock the phone first"; exit 1; }
"$P/tear-down.sh" "$D" >/dev/null 2>&1; rm -rf "$D"; mkdir -p "$D"
(cd "$IOS" && xcodebuild build-for-testing -project ConduitiOS.xcodeproj -scheme ConduitiOS -destination "id=$PHONE" -allowProvisioningUpdates -derivedDataPath "$DD" > "$D/build.log" 2>&1) || { echo "build failed: $D/build.log"; exit 1; }
xcrun devicectl device uninstall app --device "$PHONE" com.conduitapp.ios.dev >/dev/null 2>&1
"$P/bring-up.sh" "$D/run" phone | tail -1
set -a; . "$D/run/phone.env"; set +a
XT=$(ls "$DD"/Build/Products/*.xctestrun | grep -v UnitTests | head -1)
signals() {
  while IFS= read -r line; do
    case "$line" in *"conduit-signal "*) ;; *) continue ;; esac
    name="${line##*conduit-signal }"; name="${name%%[!a-z0-9-]*}"
    [ -n "$name" ] && touch "$D/run/$name" && echo "$(date -u +%H:%M:%S) $name" >> "$D/run/signals.log"
  done
}
run() {
  L="$D/$1.log"
  (until grep -qE "Test Case .*(passed|failed|skipped)" "$L" 2>/dev/null; do sleep 5; done; sleep 60; pkill -f "xcodebuild test-without-building .*PushLiveUITests/$1") &
  local ended=$!
  timeout 1500 xcodebuild test-without-building -xctestrun "$XT" -destination "id=$PHONE" -only-testing:"ConduitiOSUITests/PushLiveUITests/$1" -resultBundlePath "$D/$1.xcresult" 2>&1 | tee "$L" | signals
  kill "$ended" 2>/dev/null
  grep -E "error:|Test Case.*(passed|failed|skipped)" "$L" | grep -v "exit code 0 but"
}
run testPressAndHoldReadsTheQuestionOnceAnswersItAndAlwaysAskOpensTheApp
if grep -q "testPressAndHoldReadsTheQuestion.*passed" "$D/testPressAndHoldReadsTheQuestionOnceAnswersItAndAlwaysAskOpensTheApp.log"; then
  export TEST_RUNNER_CONDUIT_PUSH_LOCK=1
  run testZOnTheLockScreenPressAndHoldStillAsksTheHost
else
  echo "the main test failed: the lock-screen test was not run"
fi
"$P/tear-down.sh" "$D/run" >/dev/null
rm -f "$D/run/phone.env" "$D/run/handoff.json"
echo "results and screenshots: $D/*.xcresult"
