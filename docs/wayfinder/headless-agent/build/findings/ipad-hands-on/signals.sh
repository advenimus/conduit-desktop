# iPad hands-on tooling: source this, set $D (the run folder), then pipe an xcodebuild log into signals.
# The test cannot reach this Mac's files, so each signal is an XCTContext activity named
# "conduit-signal <name>", which shows as a line in the log. This turns it into the file <D>/<name>, notes
# the time in <D>/signals.log, and says what the owner has to do when the name starts with "need-".
owner_line() {
  case "$1" in
    need-scan) echo "OWNER: point the iPad's back camera at the QR code on the Mac's screen" ;;
    need-touch-chats) echo "OWNER: touch the iPad's Touch ID sensor to open Chats" ;;
    need-touch-sign) echo "OWNER: touch the Touch ID sensor with a fingerprint set up before pairing, to allow the question" ;;
    need-new-finger-then-cancel) echo "OWNER: touch the Touch ID sensor with the NEW fingerprint (it should not work), then tap Cancel on the prompt" ;;
    need-passcode) echo "OWNER: enter the iPad passcode on the prompt to allow the question" ;;
    *) echo "OWNER: the test is waiting for you ($1)" ;;
  esac
}
signals() {
  local line name
  while IFS= read -r line; do
    case "$line" in *"conduit-signal "*) ;; *) continue ;; esac
    name="${line##*conduit-signal }"; name="${name%%[!a-z0-9-]*}"
    [ -n "$name" ] || continue
    touch "$D/$name"
    echo "$(date -u +%H:%M:%S) $name" >> "$D/signals.log"
    case "$name" in need-*) echo "$(owner_line "$name") [signal: $name]" ;; esac
  done
}
