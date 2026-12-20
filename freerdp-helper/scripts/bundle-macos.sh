#!/bin/bash
#
# Bundle conduit-freerdp with its FreeRDP dylibs for distribution.
# Recursively discovers and bundles ALL non-system dylib dependencies.
# Resolves @rpath references using the local deps/install/lib/ directory.
# Creates freerdp-helper/bundle/darwin/ with the binary and all required libs.
#
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
source "$SCRIPT_DIR/macos-min-version.sh"
BUILD_DIR="$PROJECT_DIR/build"
BUNDLE_DIR="$PROJECT_DIR/bundle/darwin"
DEPS_PREFIX="$PROJECT_DIR/deps/install"
DEPS_LIB="$DEPS_PREFIX/lib"
BINARY="$BUILD_DIR/conduit-freerdp"

# Ensure binary exists
if [ ! -f "$BINARY" ]; then
    echo "Error: Binary not found at $BINARY"
    echo "Run build-macos.sh first."
    exit 1
fi

echo "=== Bundling conduit-freerdp ==="

# Clean and create bundle dir
rm -rf "$BUNDLE_DIR"
mkdir -p "$BUNDLE_DIR"

# Copy binary
cp "$BINARY" "$BUNDLE_DIR/"

# The dev app compares this stamp with build-freerdp.sh --print-stamp
if [ ! -f "$DEPS_PREFIX/.conduit-deps-version" ]; then
    echo "Error: $DEPS_PREFIX/.conduit-deps-version not found. Run build-freerdp.sh first."
    exit 1
fi
cp "$DEPS_PREFIX/.conduit-deps-version" "$BUNDLE_DIR/.conduit-deps-version"

# ── Recursively discover all non-system dylib dependencies ────────────

# Map of original_ref -> bundled_name, emulated with two parallel indexed
# arrays so the script runs on stock macOS /bin/bash (3.2), which lacks the
# `declare -A` associative arrays available only in bash 4+. The dependency
# count is small (dozens), so linear lookups are cheap.
DYLIB_REFS=()   # keys:   original dependency references (may contain @rpath/, /, .)
DYLIB_NAMES=()  # values: bundled basenames, index-aligned with DYLIB_REFS

# True if a dependency reference has already been recorded.
dylib_has_ref() {
    local key="$1" i
    for i in "${!DYLIB_REFS[@]}"; do
        [ "${DYLIB_REFS[$i]}" = "$key" ] && return 0
    done
    return 1
}

# True if a basename is one of the bundled libs (i.e. a recorded value).
dylib_has_name() {
    local key="$1" name
    for name in "${DYLIB_NAMES[@]}"; do
        [ "$name" = "$key" ] && return 0
    done
    return 1
}

is_system_lib() {
    local path="$1"
    case "$path" in
        /usr/lib/*|/System/*|@loader_path/*|@executable_path/*)
            return 0 ;;
        *)
            return 1 ;;
    esac
}

# Resolve a dylib path — handles @rpath by looking in deps/install/lib/
resolve_path() {
    local dep_path="$1"

    # @rpath reference: look in our deps lib directory
    if [[ "$dep_path" == @rpath/* ]]; then
        local basename="${dep_path#@rpath/}"
        local resolved="$DEPS_LIB/$basename"
        if [ -f "$resolved" ]; then
            echo "$resolved"
            return
        fi
    fi

    # Absolute path or other: try to resolve symlinks
    if [ -f "$dep_path" ]; then
        readlink -f "$dep_path" 2>/dev/null || realpath "$dep_path" 2>/dev/null || echo "$dep_path"
        return
    fi

    echo ""
}

# Recursively scan a file for non-system dylib dependencies
scan_deps() {
    local file="$1"
    while IFS= read -r line; do
        local dep_ref
        dep_ref=$(echo "$line" | awk '{print $1}')

        # Skip empty, system libs, and already-processed libs
        [ -z "$dep_ref" ] && continue
        is_system_lib "$dep_ref" && continue
        dylib_has_ref "$dep_ref" && continue

        local dep_name
        dep_name=$(basename "$dep_ref")

        local actual
        actual=$(resolve_path "$dep_ref")

        if [ -n "$actual" ] && [ -f "$actual" ]; then
            DYLIB_REFS+=("$dep_ref")
            DYLIB_NAMES+=("$dep_name")
            echo "  Found: $dep_ref -> $dep_name ($actual)"
            # Recurse into this dylib's dependencies
            scan_deps "$actual"
        else
            echo "  Warning: $dep_ref not found"
        fi
    done < <(otool -L "$file" | tail -n +2)
}

echo "Discovering all dependencies (recursive)..."
scan_deps "$BINARY"

echo ""
echo "Total non-system dylibs: ${#DYLIB_REFS[@]}"

# ── Copy all dylibs ──────────────────────────────────────────────────

echo ""
echo "Copying dylibs..."
for i in "${!DYLIB_REFS[@]}"; do
    dep_ref="${DYLIB_REFS[$i]}"
    name="${DYLIB_NAMES[$i]}"
    actual=$(resolve_path "$dep_ref")
    if [ -n "$actual" ] && [ -f "$actual" ]; then
        cp "$actual" "$BUNDLE_DIR/$name"
        chmod u+w "$BUNDLE_DIR/$name"
        echo "  Copied: $name"
    fi
done

# ── Bundle OpenSSL provider modules (legacy provider needed for NTLM/NLA) ──

echo ""
echo "Bundling OpenSSL provider modules..."
if [ -d "$DEPS_LIB/ossl-modules" ]; then
    mkdir -p "$BUNDLE_DIR/ossl-modules"
    cp "$DEPS_LIB/ossl-modules"/*.dylib "$BUNDLE_DIR/ossl-modules/" 2>/dev/null || true
    for f in "$BUNDLE_DIR/ossl-modules"/*.dylib; do
        [ -f "$f" ] || continue
        chmod u+w "$f"
        # Fix libcrypto reference: provider modules are in ossl-modules/ subdirectory,
        # so libcrypto.3.dylib is one level up at @loader_path/../
        while IFS= read -r line; do
            dep_path=$(echo "$line" | awk '{print $1}')
            dep_name=$(basename "$dep_path" 2>/dev/null)
            if [ "$dep_name" = "libcrypto.3.dylib" ] && [[ "$dep_path" != @loader_path/* ]]; then
                install_name_tool -change "$dep_path" "@loader_path/../libcrypto.3.dylib" "$f" 2>/dev/null || true
                echo "  Fixed: $(basename "$f"): $dep_path -> @loader_path/../libcrypto.3.dylib"
            fi
        done < <(otool -L "$f" | tail -n +2)
        echo "  Bundled: ossl-modules/$(basename "$f")"
    done
else
    echo "  WARNING: $DEPS_LIB/ossl-modules/ not found!"
    echo "  NTLM/NLA authentication will fail without the legacy provider."
    echo "  Rebuild OpenSSL with: bash build-freerdp.sh --clean && bash build-freerdp.sh"
fi

# ── Fix rpaths ───────────────────────────────────────────────────────

echo ""
echo "Fixing rpaths..."

# Bundled basenames are looked up via dylib_has_name (the DYLIB_NAMES array).

# Fix a single file: rewrite all references to bundled libs to @loader_path/
fix_references() {
    local file="$1"
    local file_name
    file_name=$(basename "$file")

    while IFS= read -r line; do
        local dep_path
        dep_path=$(echo "$line" | awk '{print $1}')
        [ -z "$dep_path" ] && continue

        local dep_name
        dep_name=$(basename "$dep_path")

        # If this dep is one of our bundled libs and not already @loader_path
        if dylib_has_name "$dep_name" && [[ "$dep_path" != @loader_path/* ]]; then
            install_name_tool -change "$dep_path" "@loader_path/$dep_name" "$file" 2>/dev/null || true
            echo "  $file_name: $dep_path -> @loader_path/$dep_name"
        fi
    done < <(otool -L "$file" | tail -n +2)
}

# Remove all non-portable rpaths from the binary, then add @loader_path
echo "Cleaning rpaths from binary..."
while IFS= read -r rp; do
    rp=$(echo "$rp" | xargs)
    [ -z "$rp" ] && continue
    case "$rp" in
        @loader_path*|@executable_path*) ;;
        *)
            install_name_tool -delete_rpath "$rp" "$BUNDLE_DIR/conduit-freerdp" 2>/dev/null || true
            echo "  Removed rpath: $rp"
            ;;
    esac
done < <(otool -l "$BUNDLE_DIR/conduit-freerdp" | grep -A2 LC_RPATH | grep "path " | sed 's/^[[:space:]]*path //' | sed 's/ (offset.*//')
install_name_tool -add_rpath @loader_path "$BUNDLE_DIR/conduit-freerdp" 2>/dev/null || true

# Fix the binary
echo "Fixing binary references..."
fix_references "$BUNDLE_DIR/conduit-freerdp"

# Fix each dylib
echo "Fixing dylib references..."
for name in "${DYLIB_NAMES[@]}"; do
    if [ -f "$BUNDLE_DIR/$name" ]; then
        # Set the install name to @loader_path/
        install_name_tool -id "@loader_path/$name" "$BUNDLE_DIR/$name" 2>/dev/null || true
        fix_references "$BUNDLE_DIR/$name"
    fi
done

# ── Ad-hoc sign everything (required for macOS Sequoia) ──────────────

echo ""
echo "Ad-hoc signing..."
for f in "$BUNDLE_DIR"/*; do
    codesign --force --sign - "$f" 2>/dev/null || true
    echo "  Signed: $(basename "$f")"
done
for f in "$BUNDLE_DIR"/ossl-modules/*.dylib; do
    [ -f "$f" ] || continue
    codesign --force --sign - "$f" 2>/dev/null || true
    echo "  Signed: ossl-modules/$(basename "$f")"
done

# ── Verify ───────────────────────────────────────────────────────────

echo ""
echo "=== Bundle complete ==="
echo "Bundle dir: $BUNDLE_DIR"
ls -lh "$BUNDLE_DIR"

echo ""
echo "Verifying binary references (should all be @loader_path/ or /usr/lib/ or /System/):"
otool -L "$BUNDLE_DIR/conduit-freerdp"

echo ""
echo "Checking for remaining non-system references..."
REMAINING=0
for f in "$BUNDLE_DIR"/*; do
    while IFS= read -r line; do
        dep_path=$(echo "$line" | awk '{print $1}')
        case "$dep_path" in
            /usr/lib/*|/System/*|@loader_path/*|@executable_path/*) ;;
            *)
                if [ -n "$dep_path" ]; then
                    echo "  WARNING: $(basename "$f") -> $dep_path"
                    REMAINING=$((REMAINING + 1))
                fi
                ;;
        esac
    done < <(otool -L "$f" | tail -n +2)
done

if [ "$REMAINING" -eq 0 ]; then
    echo "  All references resolved!"
else
    echo "  $REMAINING unresolved references (may cause runtime errors on machines without these libs)"
fi

echo ""
echo "Checking minimum macOS version (must not exceed $MACOSX_DEPLOYMENT_TARGET)..."
TOO_NEW=0
while IFS= read -r -d '' f; do
    file -b "$f" | grep -q "Mach-O" || continue
    minos=$(otool -l "$f" | awk '/LC_BUILD_VERSION/{b=1} b&&/minos/{print $2; exit} /LC_VERSION_MIN_MACOSX/{v=1} v&&/version/{print $2; exit}')
    if [ -z "$minos" ]; then
        echo "  ERROR: $(basename "$f") has no minimum macOS version"
        TOO_NEW=$((TOO_NEW + 1))
    elif [ "$(printf '%s\n%s\n' "$minos" "$MACOSX_DEPLOYMENT_TARGET" | sort -V | tail -1)" != "$MACOSX_DEPLOYMENT_TARGET" ]; then
        echo "  ERROR: $(basename "$f") requires macOS $minos"
        TOO_NEW=$((TOO_NEW + 1))
    fi
done < <(find "$BUNDLE_DIR" -type f -print0)
if [ "$TOO_NEW" -ne 0 ]; then
    echo "  $TOO_NEW file(s) need a newer macOS than $MACOSX_DEPLOYMENT_TARGET"
    exit 1
fi
echo "  All files run on macOS $MACOSX_DEPLOYMENT_TARGET"
