#!/bin/bash
#
# Check that the built helper asks the app about a server it is redirected to, and never opens a session on it
# without a yes. macOS and Linux.
# Needs the dependencies (build-freerdp.sh) and the bundle.
#
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
PREFIX="$PROJECT_DIR/deps/install"
OUT_DIR="$PROJECT_DIR/build/tests/redirect"
case "$(uname -s)" in
    Darwin) PLATFORM="darwin" ;;
    *) PLATFORM="linux" ;;
esac

mkdir -p "$OUT_DIR"
"${CC:-cc}" -std=gnu11 -Wall -Wextra -Werror \
    -isystem "$PREFIX/include/freerdp3" -isystem "$PREFIX/include/winpr3" -isystem "$PREFIX/include" \
    "$SCRIPT_DIR/redirect_server.c" \
    -L"$PREFIX/lib" -lfreerdp3 -lwinpr3 -lcrypto -Wl,-rpath,"$PREFIX/lib" \
    -o "$OUT_DIR/redirect_server"

node "$SCRIPT_DIR/redirect-check.mjs" \
    "${1:-$PROJECT_DIR/bundle/$PLATFORM/conduit-freerdp}" "$OUT_DIR/redirect_server"
