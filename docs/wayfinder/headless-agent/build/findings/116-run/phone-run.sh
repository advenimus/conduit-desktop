#!/bin/bash
# Scratch: one phone run. Usage: phone-run.sh <udid> <derived data> <out dir> <vault file> <password>
set -u
UDID="$1"; DD="$2"; OUT="$3"; VAULT="$4"; PW="$5"
P="$(cd "$(dirname "$0")" && pwd)"
LOCK=/private/tmp/claude-501/s/996511608494/scratchpad/live.lock
rm -rf "$OUT"; mkdir -p "$OUT"
mkdir "$LOCK" 2>/dev/null || { echo "live lock held by someone else"; exit 3; }
trap 'rmdir "$LOCK" 2>/dev/null' EXIT
xcrun simctl uninstall "$UDID" com.conduitapp.ios >/dev/null 2>&1
xcrun simctl keychain "$UDID" reset >/dev/null 2>&1
node "$P/phone-host2.mjs" "$OUT" "$UDID" "$VAULT" "$PW" > "$OUT/driver.log" 2>&1 &
DRIVER=$!
until [ -f "$OUT/desk-ready" ] || ! kill -0 $DRIVER 2>/dev/null; do sleep 2; done
[ -f "$OUT/desk-ready" ] || { echo "driver did not get ready"; tail -20 "$OUT/driver.log"; exit 1; }
XT=$(ls "$DD"/Build/Products/*.xctestrun | grep -v UnitTests | head -1)
export TEST_RUNNER_CONDUIT_MEMORY_HANDOFF="$OUT/handoff.json"
xcodebuild test-without-building -xctestrun "$XT" -destination "platform=iOS Simulator,id=$UDID" \
  -only-testing:ConduitiOSUITests/MemoryVaultLiveUITests -resultBundlePath "$OUT/phone.xcresult" > "$OUT/phone.log" 2>&1 &
XB=$!
( until grep -q "Test Suite 'All tests'\|\*\* TEST.*\*\*" "$OUT/phone.log" 2>/dev/null; do kill -0 $XB 2>/dev/null || exit 0; sleep 5; done; sleep 120; kill $XB 2>/dev/null ) &
WATCH=$!
wait $XB
kill $WATCH 2>/dev/null
[ -f "$OUT/desk-done" ] || touch "$OUT/phone-stopped"
wait $DRIVER
echo "driver exit $?"
grep -E "Test Case.*(passed|failed|skipped)|error:" "$OUT/phone.log" | grep -v "exit code 0 but"
grep -E 'ok|FAIL' "$OUT/driver.log" | grep '^\[host\]'
