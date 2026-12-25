#!/bin/bash
#
# Build FreeRDP3 and all dependencies from source for conduit-freerdp.
# No Homebrew or system package manager dependencies required.
#
# Dependencies built:
#   1. OpenSSL 3.5 LTS (TLS/crypto for RDP)
#   2. FFmpeg minimal (H.264 codec for GFX pipeline)
#   3. FreeRDP 3.35   (with BUILTIN_CHANNELS=ON for RDPDR)
#
# Usage: bash build-freerdp.sh [--clean | --print-stamp]
#
# Local builds share one copy of the deps across checkouts and worktrees
# (~/Library/Caches/conduit-freerdp on macOS, $XDG_CACHE_HOME/conduit-freerdp
# on Linux); freerdp-helper/deps is a symlink to it. GitHub Actions keeps them in-tree so
# actions/cache can restore them. Override with CONDUIT_FREERDP_DEPS_DIR.
#
set -e

OPENSSL_VERSION="3.5.10"
FFMPEG_VERSION="9.1"
FREERDP_VERSION="3.35.0"
# Every source archive is checked against these before it is unpacked.
OPENSSL_SHA256="809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03"
FFMPEG_SHA256="a7a5c7219a9232e2017f7584922b50e96c1d6d7b55737184f94e394a229d13c7"
FREERDP_SHA256="573106e98d0a5cc74d7321ac0966bc0a73a5e02f2c0acca72a2de30fbe39acb8"
# Bump when build flags below change, so shared caches rebuild.
DEPS_CACHE_REVISION=5

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
LOCAL_DEPS="$SCRIPT_DIR/deps"
OS=$(uname -s)   # Darwin or Linux
ARCH=$(uname -m)
# Detect native architecture even under Rosetta
if [ "$OS" = "Darwin" ] && [ "$ARCH" = "x86_64" ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null)" = "1" ]; then
    ARCH="arm64"
fi
NCPU=$(sysctl -n hw.ncpu 2>/dev/null || nproc 2>/dev/null || echo 4)

# OpenSSL loads settings and trusted certificates from this folder, so it must be one only an
# administrator can create. Conduit never creates it.
if [ "$OS" = "Darwin" ]; then
    OPENSSL_SETTINGS_DIR="/Library/Conduit/ssl"
else
    OPENSSL_SETTINGS_DIR="/etc/conduit/ssl"
fi

# Platform-specific library extension
if [ "$OS" = "Darwin" ]; then
    LIB_EXT="dylib"
    source "$SCRIPT_DIR/scripts/macos-min-version.sh"
else
    LIB_EXT="so"
fi

DEPS_STAMP="openssl${OPENSSL_VERSION}-ffmpeg${FFMPEG_VERSION}-freerdp${FREERDP_VERSION}-r${DEPS_CACHE_REVISION}"
if [ "$OS" = "Darwin" ]; then DEPS_STAMP="$DEPS_STAMP-macos$MACOSX_DEPLOYMENT_TARGET"; fi
STAMP_NAME=".conduit-deps-version"

# The app and the build scripts compare against this without building.
if [ "${1:-}" = "--print-stamp" ]; then
    echo "$DEPS_STAMP"
    exit 0
fi

deps_stamp_matches() {
    [ "$(cat "$1/$STAMP_NAME" 2>/dev/null)" = "$DEPS_STAMP" ]
}

# FreeRDP 3 installs libfreerdp3; some 3.x builds name it libfreerdp0.
freerdp_installed() {
    [ -f "$1/lib/libfreerdp3.${LIB_EXT}" ] || [ -f "$1/lib/libfreerdp0.${LIB_EXT}" ]
}

# ── Where the deps live ──────────────────────────────────────────────

if [ -n "${CONDUIT_FREERDP_DEPS_DIR:-}" ]; then
    DEPS_DIR="$CONDUIT_FREERDP_DEPS_DIR"
elif [ -n "${GITHUB_ACTIONS:-}" ]; then
    DEPS_DIR="$LOCAL_DEPS"
elif [ -d "$LOCAL_DEPS" ] && [ ! -L "$LOCAL_DEPS" ] && freerdp_installed "$LOCAL_DEPS/install" \
    && deps_stamp_matches "$LOCAL_DEPS/install"; then
    # A complete in-tree build from before the shared cache existed.
    DEPS_DIR="$LOCAL_DEPS"
else
    if [ "$OS" = "Darwin" ]; then
        CACHE_ROOT="$HOME/Library/Caches"
    else
        CACHE_ROOT="${XDG_CACHE_HOME:-$HOME/.cache}"
    fi
    DEPS_DIR="$CACHE_ROOT/conduit-freerdp/${DEPS_STAMP}-${OS}-${ARCH}"
fi

# OpenSSL's shared-library link splits --prefix on spaces (e.g. "SSD Storage").
case "$DEPS_DIR" in
    *" "*)
        echo "Error: dependency directory contains a space: $DEPS_DIR"
        echo "OpenSSL cannot build there. Set CONDUIT_FREERDP_DEPS_DIR to a path without spaces."
        exit 1
        ;;
esac

# All deps install to a shared prefix so cmake/pkg-config finds everything
PREFIX="$DEPS_DIR/install"

if [ "$1" = "--clean" ]; then
    echo "Cleaning all dependency builds in $DEPS_DIR..."
    rm -rf "$DEPS_DIR"
    [ -L "$LOCAL_DEPS" ] && rm "$LOCAL_DEPS"
    echo "Done. Run again without --clean to rebuild."
    exit 0
fi

# Point freerdp-helper/deps at the shared copy; the other build scripts,
# CMakeLists.txt, and the app's auto-build all look there.
link_local_deps() {
    [ "$DEPS_DIR" = "$LOCAL_DEPS" ] && return
    if [ -L "$LOCAL_DEPS" ]; then
        [ "$(readlink "$LOCAL_DEPS")" = "$DEPS_DIR" ] && return
        rm "$LOCAL_DEPS"
    elif [ -e "$LOCAL_DEPS" ]; then
        echo "Removing outdated or incomplete in-tree deps at $LOCAL_DEPS"
        rm -rf "$LOCAL_DEPS"
    fi
    ln -s "$DEPS_DIR" "$LOCAL_DEPS"
}

# Worktrees can start builds at the same time; only one may write the cache.
LOCK_DIR="$DEPS_DIR.lock"
acquire_lock() {
    mkdir -p "$(dirname "$DEPS_DIR")"
    while ! mkdir "$LOCK_DIR" 2>/dev/null; do
        local holder
        holder=$(cat "$LOCK_DIR/pid" 2>/dev/null || true)
        if [ -n "$holder" ] && ! kill -0 "$holder" 2>/dev/null; then
            echo "Removing stale lock left by process $holder"
            rm -rf "$LOCK_DIR"
            continue
        fi
        echo "Another build (pid ${holder:-unknown}) is using $DEPS_DIR; waiting..."
        sleep 10
    done
    echo $$ > "$LOCK_DIR/pid"
    trap 'rm -rf "$LOCK_DIR"' EXIT
}

acquire_lock
link_local_deps

echo "=== Building FreeRDP ${FREERDP_VERSION} + dependencies from source ==="
echo "Architecture: $ARCH"
echo "CPU cores: $NCPU"
echo "Install prefix: $PREFIX"
echo ""

# Check build tools
for tool in cmake ninja cc; do
    if ! command -v "$tool" &>/dev/null; then
        echo "Error: $tool not found."
        echo "  macOS:    xcode-select --install && pip3 install cmake ninja"
        echo "  Windows:  choco install cmake ninja visualstudio2022buildtools"
        echo "  Linux:    apt install cmake ninja-build build-essential"
        exit 1
    fi
done

# NASM is needed for OpenSSL assembly optimizations on x86_64
if [ "$ARCH" = "x86_64" ] && ! command -v nasm &>/dev/null; then
    echo "Warning: nasm not found, OpenSSL will build without x86 assembly optimizations"
fi

# The per-library "already built" checks below look only for a file, so an
# install from other versions (a CI cache restored by prefix, an old in-tree
# deps folder) would be kept. Start over unless it carries this stamp.
if [ -d "$PREFIX" ] && ! deps_stamp_matches "$PREFIX"; then
    echo "Dependencies in $DEPS_DIR are not $DEPS_STAMP; rebuilding them"
    rm -rf "$PREFIX" "$DEPS_DIR/openssl-src" "$DEPS_DIR/ffmpeg-src" \
        "$DEPS_DIR/freerdp-src" "$DEPS_DIR/freerdp-build"
fi

mkdir -p "$DEPS_DIR" "$PREFIX"
echo "$DEPS_STAMP" > "$PREFIX/$STAMP_NAME"

# ── Helper to download + extract ─────────────────────────────────────

sha256_of() {
    if command -v sha256sum &>/dev/null; then
        sha256sum "$1" | cut -d' ' -f1
    else
        shasum -a 256 "$1" | cut -d' ' -f1
    fi
}

download_extract() {
    local url="$1"
    local dest="$2"
    local expected="$3"
    local tarball="$DEPS_DIR/$(basename "$url")"

    if [ -d "$dest" ]; then
        echo "  Source already exists: $dest"
        return
    fi

    echo "  Downloading: $url"
    curl -fL "$url" -o "$tarball"
    local actual
    actual="$(sha256_of "$tarball")"
    if [ "$actual" != "$expected" ]; then
        rm -f "$tarball"
        echo "Error: $(basename "$url") has SHA-256 $actual, expected $expected. Refusing to build from it."
        exit 1
    fi
    mkdir -p "$dest"
    tar xzf "$tarball" -C "$dest" --strip-components=1
    rm "$tarball"
}

# ── 1. Build OpenSSL ─────────────────────────────────────────────────

build_openssl() {
    local SRC="$DEPS_DIR/openssl-src"
    local BUILD_MARKER="$PREFIX/lib/libssl.${LIB_EXT}"

    if [ -f "$BUILD_MARKER" ]; then
        echo "[1/3] OpenSSL ${OPENSSL_VERSION} — already built"
        return
    fi

    echo "[1/3] Building OpenSSL ${OPENSSL_VERSION}..."
    download_extract \
        "https://github.com/openssl/openssl/releases/download/openssl-${OPENSSL_VERSION}/openssl-${OPENSSL_VERSION}.tar.gz" \
        "$SRC" \
        "$OPENSSL_SHA256"

    cd "$SRC"

    local target
    if [ "$OS" = "Darwin" ]; then
        if [ "$ARCH" = "arm64" ]; then
            target="darwin64-arm64-cc"
        else
            target="darwin64-x86_64-cc"
        fi
    else
        # Linux
        if [ "$ARCH" = "aarch64" ]; then
            target="linux-aarch64"
        else
            target="linux-x86_64"
        fi
    fi

    ./Configure "$target" \
        --prefix="$PREFIX" \
        --openssldir="$OPENSSL_SETTINGS_DIR" \
        --libdir=lib \
        shared \
        enable-legacy \
        no-tests \
        no-docs

    make -j"$NCPU"
    make install_sw  # skip docs/manpages

    # Verify legacy provider was built (required for NTLM/NLA auth)
    if [ ! -f "$PREFIX/lib/ossl-modules/legacy.${LIB_EXT}" ]; then
        echo "ERROR: OpenSSL legacy provider not found at $PREFIX/lib/ossl-modules/legacy.${LIB_EXT}"
        echo "NTLM authentication will not work without it."
        exit 1
    fi

    echo "  OpenSSL installed to $PREFIX (legacy provider: OK)"
}

# Also run on a library built earlier, so a failed check cannot be skipped by starting the build again.
check_openssl_settings_dir() {
    local settings
    settings="$(LD_LIBRARY_PATH="$PREFIX/lib" "$PREFIX/bin/openssl" version -d)"
    if [ "$settings" != "OPENSSLDIR: \"$OPENSSL_SETTINGS_DIR\"" ]; then
        echo "ERROR: OpenSSL reports $settings, expected $OPENSSL_SETTINGS_DIR"
        exit 1
    fi
}

# ── 2. Build FFmpeg (minimal — just codecs for H.264) ────────────────

build_ffmpeg() {
    local SRC="$DEPS_DIR/ffmpeg-src"
    local BUILD_MARKER="$PREFIX/lib/libavcodec.${LIB_EXT}"

    if [ -f "$BUILD_MARKER" ]; then
        echo "[2/3] FFmpeg ${FFMPEG_VERSION} — already built"
        return
    fi

    echo "[2/3] Building FFmpeg ${FFMPEG_VERSION} (minimal)..."
    download_extract \
        "https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.gz" \
        "$SRC" \
        "$FFMPEG_SHA256"

    cd "$SRC"

    # Minimal build: only libavcodec + libavutil (needed by FreeRDP for H.264)
    local FFMPEG_EXTRA_FLAGS=""
    local EXTRA_CFLAGS="-I${PREFIX}/include"
    local EXTRA_LDFLAGS="-L${PREFIX}/lib"

    if [ "$ARCH" = "x86_64" ] && ! command -v nasm &>/dev/null; then
        FFMPEG_EXTRA_FLAGS="--disable-x86asm"
    fi

    # macOS cross-compilation: ensure compiler targets arm64 when building for arm64.
    # The GitHub Actions runner may run as x86_64 under Rosetta on Apple Silicon,
    # so FFmpeg's configure auto-detects x86_64 unless we explicitly set -arch arm64.
    if [ "$OS" = "Darwin" ] && [ "$ARCH" = "arm64" ]; then
        EXTRA_CFLAGS="$EXTRA_CFLAGS -arch arm64"
        EXTRA_LDFLAGS="$EXTRA_LDFLAGS -arch arm64"
    fi

    # Fix FFmpeg CABAC assembly error (still present in 9.1) on ARM64 (Apple Clang rejects "I" constraint
    # for values like 512, 1152 in inline asm operands). Replace constraint "I" with "i"
    # only in operand positions (preceded by ] from symbolic name bracket), not in
    # assembly template strings. This is safe because ] doesn't appear in ARM64 asm.
    if [ "$ARCH" = "arm64" ] || [ "$ARCH" = "aarch64" ]; then
        local CABAC_FILE="libavcodec/aarch64/cabac.h"
        if [ -f "$CABAC_FILE" ] && grep -q '"I"(' "$CABAC_FILE"; then
            echo "  Patching $CABAC_FILE (ARM64 asm constraint fix)..."
            if [ "$OS" = "Darwin" ]; then
                sed -i '' 's/\]"I"(/\]"i"(/g' "$CABAC_FILE"
            else
                sed -i 's/\]"I"(/\]"i"(/g' "$CABAC_FILE"
            fi
        fi
    fi

    ./configure \
        --prefix="$PREFIX" \
        --arch="$ARCH" \
        --enable-shared \
        --disable-static \
        --disable-programs \
        --disable-doc \
        --disable-htmlpages \
        --disable-manpages \
        --disable-podpages \
        --disable-txtpages \
        --disable-network \
        --disable-everything \
        --enable-decoder=h264 \
        --enable-parser=h264 \
        --enable-swscale \
        --disable-xlib \
        --disable-libxcb \
        --extra-cflags="$EXTRA_CFLAGS" \
        --extra-ldflags="$EXTRA_LDFLAGS" \
        $FFMPEG_EXTRA_FLAGS

    make -j"$NCPU"
    make install
    echo "  FFmpeg installed to $PREFIX"
}

# ── 3. Build FreeRDP ─────────────────────────────────────────────────

build_freerdp() {
    local SRC="$DEPS_DIR/freerdp-src"
    local BUILD="$DEPS_DIR/freerdp-build"
    if freerdp_installed "$PREFIX"; then
        echo "[3/3] FreeRDP ${FREERDP_VERSION} — already built"
        return
    fi

    echo "[3/3] Building FreeRDP ${FREERDP_VERSION} (BUILTIN_CHANNELS=ON)..."
    download_extract \
        "https://github.com/FreeRDP/FreeRDP/releases/download/${FREERDP_VERSION}/freerdp-${FREERDP_VERSION}.tar.gz" \
        "$SRC" \
        "$FREERDP_SHA256"

    # Point cmake to our local deps ONLY — exclude system/Homebrew paths
    export PKG_CONFIG_PATH="$PREFIX/lib/pkgconfig:$PREFIX/lib64/pkgconfig"
    export CMAKE_PREFIX_PATH="$PREFIX"

    # Platform-specific cmake flags
    local PLATFORM_FLAGS=""
    if [ "$OS" = "Darwin" ]; then
        PLATFORM_FLAGS="-DCMAKE_OSX_ARCHITECTURES=$ARCH -DCMAKE_IGNORE_PREFIX_PATH=/opt/homebrew;/usr/local"
    fi

    cmake -S "$SRC" -B "$BUILD" -G Ninja \
        -DCMAKE_BUILD_TYPE=Release \
        -DCMAKE_INSTALL_PREFIX="$PREFIX" \
        -DCMAKE_INSTALL_LIBDIR=lib \
        -DCMAKE_PREFIX_PATH="$PREFIX" \
        $PLATFORM_FLAGS \
        -DOPENSSL_ROOT_DIR="$PREFIX" \
        -DBUILD_SHARED_LIBS=ON \
        -DWITH_CLIENT=ON \
        -DWITH_CLIENT_SDL=OFF \
        -DWITH_CLIENT_SDL2=OFF \
        -DWITH_CLIENT_SDL3=OFF \
        -DWITH_CLIENT_MAC=OFF \
        -DWITH_SERVER=OFF \
        -DWITH_SHADOW=OFF \
        -DWITH_PROXY=OFF \
        -DWITH_SAMPLE=OFF \
        -DWITH_MANPAGES=OFF \
        -DWITH_X11=OFF \
        -DWITH_WEBVIEW=OFF \
        -DWITH_JPEG=OFF \
        -DWITH_GFX_H264=ON \
        -DWITH_FFMPEG=ON \
        -DWITH_JSON_DISABLED=ON \
        -DWITH_PCSC=OFF \
        -DWITH_CUPS=OFF \
        -DWITH_PULSE=OFF \
        -DWITH_ALSA=OFF \
        -DWITH_OSS=OFF \
        -DWITH_FUSE=OFF \
        -DCHANNEL_URBDRC=OFF \
        -DWITH_SIMD=OFF \
        -DUSE_VERSION_FROM_GIT_TAG=OFF

    cmake --build "$BUILD" -j"$NCPU"
    cmake --install "$BUILD"
    echo "  FreeRDP installed to $PREFIX"
}

# ── Run all builds ───────────────────────────────────────────────────

build_openssl
check_openssl_settings_dir
build_ffmpeg
build_freerdp

echo ""
echo "=== All dependencies built ==="
echo "Install prefix: $PREFIX"
echo "Libraries:      $PREFIX/lib/"
echo "Headers:        $PREFIX/include/"
echo "Pkg-config:     $PREFIX/lib/pkgconfig/"
echo ""
echo "Next: cd build && cmake .. -G Ninja && ninja"
