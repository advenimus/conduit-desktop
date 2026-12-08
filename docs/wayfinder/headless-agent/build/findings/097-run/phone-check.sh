#!/bin/bash
# 097 run tooling: the whole push check on the owner's iPhone in one command, ending with the
# lock-screen test, which leaves the phone locked. Needs the phone unlocked, cabled, with Conduit Dev
# allowed to be reinstalled, and the local stack up. The driver's fourth question, asked once the lock
# test has started, is the push that wakes the locked phone.
# Usage: phone-check.sh [<phone udid>]   (default: the owner's iPhone)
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
run() { timeout 1500 xcodebuild test-without-building -xctestrun "$XT" -destination "id=$PHONE" -only-testing:"ConduitiOSUITests/PushLiveUITests/$1" -resultBundlePath "$D/$1.xcresult" > "$D/$1.log" 2>&1; grep -E "error:|Test Case.*(passed|failed|skipped)" "$D/$1.log" | grep -v "exit code 0 but"; }
run testPressAndHoldReadsTheQuestionOnceAnswersItAndAlwaysAskOpensTheApp
if grep -q "testPressAndHoldReadsTheQuestion.*passed" "$D/testPressAndHoldReadsTheQuestionOnceAnswersItAndAlwaysAskOpensTheApp.log"; then
  export TEST_RUNNER_CONDUIT_PUSH_LOCK=1
  # Xcode can take many minutes to start a run, so the host asks only once the lock test is under way.
  L="$D/testZOnTheLockScreenPressAndHoldStillAsksTheHost.log"
  (until grep -q "testZOnTheLockScreenPressAndHoldStillAsksTheHost]' started" "$L" 2>/dev/null; do sleep 2; done; sleep 20; touch "$D/run/locked") &
  WATCH=$!
  run testZOnTheLockScreenPressAndHoldStillAsksTheHost
  kill "$WATCH" 2>/dev/null
else
  echo "the main test failed: the lock-screen test was not run"
fi
"$P/tear-down.sh" "$D/run" >/dev/null
rm -f "$D/run/phone.env" "$D/run/handoff.json"
echo "results and screenshots: $D/*.xcresult"
