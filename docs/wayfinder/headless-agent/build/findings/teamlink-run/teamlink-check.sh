#!/bin/bash
# One TeamCredentialLinkLiveUITests run on a simulator against the desktop teamlink-driver.mjs holds
# open. Modeled on ../028-run/phone-check.sh; takes the shared live lock for the run only.
# Usage: teamlink-check.sh <udid> <derived data> <out dir>
set -u
UDID="$1"; DD="$2"; OUT="$3"
P="$(cd "$(dirname "$0")" && pwd)"
LOCK="${CONDUIT_LIVE_LOCK:-/private/tmp/claude-501/s/996511608494/scratchpad/live.lock}"
BUNDLE=com.conduitapp.ios
rm -rf "$OUT"; mkdir -p "$OUT"
until mkdir "$LOCK" 2>/dev/null; do echo "live lock held, waiting"; sleep 30; done
trap 'rmdir "$LOCK" 2>/dev/null' EXIT
xcrun simctl uninstall "$UDID" "$BUNDLE" >/dev/null 2>&1
xcrun simctl keychain "$UDID" reset >/dev/null 2>&1
node "$P/teamlink-driver.mjs" "$OUT" > "$OUT/driver.log" 2>&1 &
DRIVER=$!
until [ -f "$OUT/desk-ready" ] || [ -f "$OUT/desk-failed" ] || ! kill -0 $DRIVER 2>/dev/null; do sleep 2; done
if [ ! -f "$OUT/desk-ready" ]; then echo "driver did not get ready: $OUT/driver.log"; touch "$OUT/stop"; wait $DRIVER; exit 1; fi
XT=$(ls "$DD"/Build/Products/*.xctestrun | grep -v UnitTests | head -1)
export TEST_RUNNER_CONDUIT_TEAM_LINK_HANDOFF="$OUT/handoff.json"
xcodebuild test-without-building -xctestrun "$XT" -destination "platform=iOS Simulator,id=$UDID" \
  -only-testing:"ConduitiOSUITests/TeamCredentialLinkLiveUITests" -resultBundlePath "$OUT/phone.xcresult" > "$OUT/phone.log" 2>&1 &
XB=$!
( until grep -q "Test Suite 'All tests'\|\*\* TEST.*\*\*" "$OUT/phone.log" 2>/dev/null; do kill -0 $XB 2>/dev/null || exit 0; sleep 5; done; sleep 240; kill $XB 2>/dev/null ) &
WATCH=$!
wait $XB
kill $WATCH 2>/dev/null
touch "$OUT/stop"
wait $DRIVER
echo "driver exit $?"
grep -E "Test Case.*(passed|failed|skipped)|error:" "$OUT/phone.log" | grep -v "exit code 0 but"
grep -E 'PASS|FAIL' "$OUT/driver.log" 2>/dev/null
