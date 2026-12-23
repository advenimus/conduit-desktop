#!/bin/bash
#
# Build conduit-freerdp helper binary on macOS.
# Requires: cmake ninja (brew install cmake ninja)
# FreeRDP is built from source via build-freerdp.sh (no Homebrew freerdp needed)
#
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
source "$SCRIPT_DIR/macos-min-version.sh"
BUILD_DIR="$PROJECT_DIR/build"
DEPS_PREFIX="$PROJECT_DIR/deps/install"

echo "=== Building conduit-freerdp ==="
echo "Project dir: $PROJECT_DIR"

# Check build tools
if ! command -v cmake &>/dev/null; then
    echo "Error: cmake not found. Install with: brew install cmake"
    exit 1
fi

if ! command -v ninja &>/dev/null; then
    echo "Error: ninja not found. Install with: brew install ninja"
    exit 1
fi

# A no-op when the deps match the pinned versions. Otherwise it rebuilds them
# and re-points deps/ at the right cache folder.
bash "$PROJECT_DIR/build-freerdp.sh"

# Detect architecture (handle Rosetta — use native arch on Apple Silicon)
ARCH=$(uname -m)
if [ "$ARCH" = "x86_64" ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null)" = "1" ]; then
    ARCH="arm64"
fi
echo "Architecture: $ARCH"
echo "Deps prefix: $DEPS_PREFIX"

# Create build directory
mkdir -p "$BUILD_DIR"
cd "$BUILD_DIR"

# Set PKG_CONFIG_PATH so cmake's pkg_check_modules finds locally-built FreeRDP
export PKG_CONFIG_PATH="$DEPS_PREFIX/lib/pkgconfig:${PKG_CONFIG_PATH:-}"

# Configure and build with Ninja
cmake -G Ninja \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_OSX_ARCHITECTURES="$ARCH" \
    -DCMAKE_OSX_DEPLOYMENT_TARGET="$MACOSX_DEPLOYMENT_TARGET" \
    "$PROJECT_DIR"

ninja

echo ""
echo "=== Build complete ==="
echo "Binary: $BUILD_DIR/conduit-freerdp"
ls -la "$BUILD_DIR/conduit-freerdp"
file "$BUILD_DIR/conduit-freerdp"
