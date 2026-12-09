#!/bin/bash
# 028 run tooling: one SeveralVaultsLiveUITests run on a simulator against a desktop the driver holds
# open with several vaults. Needs the iOS app built for testing into <derived data> (xcodebuild
# build-for-testing -scheme ConduitiOS -derivedDataPath <derived data>) and the local stack up.
# Takes the shared live lock for the run only. The app is removed and the simulator's keychain reset
# first, so no account is signed in. Usage: phone-check.sh <udid> <derived data> <free|pro|team> <out dir>
set -u
UDID="$1"; DD="$2"; PLAN="$3"; OUT="$4"
P="$(cd "$(dirname "$0")" && pwd)"
LOCK="${CONDUIT_LIVE_LOCK:-/private/tmp/claude-501/s/996511608494/scratchpad/live.lock}"
BUNDLE=com.conduitapp.ios
case "$PLAN" in
  free) TEST=testFreePlanTakesOneVaultAndLeavesTheDesktopsOtherVaultOpen ;;
  *) TEST=testPaidPlanOpensBesideTheDesktopsVaultsAndEditsSyncBothWays ;;
esac
rm -rf "$OUT"; mkdir -p "$OUT"
until mkdir "$LOCK" 2>/dev/null; do echo "live lock held, waiting"; sleep 30; done
trap 'rmdir "$LOCK" 2>/dev/null' EXIT
xcrun simctl uninstall "$UDID" "$BUNDLE" >/dev/null 2>&1
xcrun simctl keychain "$UDID" reset >/dev/null 2>&1
node "$P/host-driver.mjs" "$OUT" "$UDID" "$PLAN" > "$OUT/driver.log" 2>&1 &
DRIVER=$!
until [ -f "$OUT/desk-ready" ] || [ -f "$OUT/desk-failed" ] || ! kill -0 $DRIVER 2>/dev/null; do sleep 2; done
if [ ! -f "$OUT/desk-ready" ]; then echo "driver did not get ready: $OUT/driver.log"; touch "$OUT/stop"; wait $DRIVER; exit 1; fi
XT=$(ls "$DD"/Build/Products/*.xctestrun | grep -v UnitTests | head -1)
export TEST_RUNNER_CONDUIT_VAULTS_HANDOFF="$OUT/handoff.json"
xcodebuild test-without-building -xctestrun "$XT" -destination "platform=iOS Simulator,id=$UDID" \
  -only-testing:"ConduitiOSUITests/SeveralVaultsLiveUITests/$TEST" -resultBundlePath "$OUT/phone.xcresult" > "$OUT/phone.log" 2>&1 &
XB=$!
# xcodebuild can hang after the tests end; stop it a few minutes after the summary.
( until grep -q "Test Suite 'All tests'\|\*\* TEST.*\*\*" "$OUT/phone.log" 2>/dev/null; do kill -0 $XB 2>/dev/null || exit 0; sleep 5; done; sleep 240; kill $XB 2>/dev/null ) &
WATCH=$!
wait $XB
kill $WATCH 2>/dev/null
touch "$OUT/stop"
wait $DRIVER
echo "driver exit $?"
grep -E "Test Case.*(passed|failed|skipped)|error:" "$OUT/phone.log" | grep -v "exit code 0 but"
grep -cE '"ok": true' "$OUT/checks.json" 2>/dev/null | sed 's/^/desktop checks passed: /'
grep -E 'FAIL|NOTE' "$OUT/driver.log" 2>/dev/null
