# Building the FreeRDP Helper Binary

The `conduit-freerdp` C helper binary provides headless RDP connectivity for Conduit. It communicates with the Electron main process via stdin (JSON commands) and stdout (binary-framed bitmap updates).

## Architecture

```
Electron Main Process
    ├── stdin → JSON commands (connect, mouse, keyboard, resize, disconnect, cert_response)
    └── stdout ← Binary frames (connected, bitmap_update, resized, cert_verify, disconnected, error)
          └── conduit-freerdp (C binary, spawned as child process)
                └── FreeRDP 3.x library (handles RDP protocol)
```

A certificate FreeRDP cannot verify itself (the computer's or the RD Gateway's) comes to Electron as a `cert_verify` frame with the PEM; the helper waits on stdin for the `cert_response` with the same id. Electron decides from the trusted servers it keeps (`electron/services/host-trust/`), and the helper answers FreeRDP with "this connection only", so FreeRDP's own certificate store (in the `configDir` Electron sends) is never written.

## Prerequisites

### macOS

```bash
# Xcode command line tools (provides clang, make)
xcode-select --install

# Build tools
brew install cmake ninja

# Optional: NASM for OpenSSL x86_64 assembly optimizations
brew install nasm  # Only needed on Intel Macs
```

### Windows

- **Visual Studio Build Tools 2022** with "Desktop development with C++" workload
  - Download from: https://visualstudio.microsoft.com/downloads/#build-tools-for-visual-studio-2022
- **CMake** 3.16+ (included with VS Build Tools, or install separately)
- **Perl** (Strawberry Perl) to configure OpenSSL

Windows builds compile OpenSSL, zlib and FreeRDP from source, like the other platforms. H.264 is off there: no FFmpeg and no Media Foundation.

### Linux (Ubuntu/Debian)

```bash
sudo apt-get install cmake ninja-build patchelf pkg-config \
    build-essential nasm
```

## Local Build

### macOS

```bash
cd freerdp-helper

# Step 1: Build dependencies (OpenSSL, FFmpeg, FreeRDP) — first time only, ~10-20 min
bash build-freerdp.sh

# Step 2: Build the helper binary
bash scripts/build-macos.sh

# Step 3: Create self-contained bundle (collects dylibs, fixes rpaths)
bash scripts/bundle-macos.sh

# Output: bundle/darwin/conduit-freerdp + dylibs
```

### Windows

```powershell
cd freerdp-helper

# Single script handles everything (deps + build + bundle)
powershell -ExecutionPolicy Bypass -File scripts/build-windows.ps1

# Output: bundle/win32/conduit-freerdp.exe + DLLs
```

### Linux

```bash
cd freerdp-helper

# Step 1: Build dependencies (same script as macOS, auto-detects Linux)
bash build-freerdp.sh

# Step 2: Build binary + create bundle (patchelf for RPATH)
bash scripts/build-linux.sh

# Output: bundle/linux/conduit-freerdp + .so files
```

## Development Workflow

During development, the Electron app auto-detects the binary at:
- **macOS**: `freerdp-helper/bundle/darwin/conduit-freerdp`
- **Windows**: `freerdp-helper/bundle/win32/conduit-freerdp.exe`
- **Linux**: `freerdp-helper/bundle/linux/conduit-freerdp`

If the binary is missing, the auto-build system (`build-helper.ts`) will attempt to build it automatically on first use.

For production builds, `electron-builder` copies the platform-specific bundle into the app's `resources/freerdp/` directory.

## CI/CD

GitHub Actions builds the helper binary for all platforms on:
- Push/PR changes to `freerdp-helper/**`
- Tag push (`v*`) — creates a GitHub Release with platform bundles

See `.github/workflows/build-freerdp.yml` for the full workflow.

### Build Matrix

| Runner | Platform | Architecture |
|--------|----------|--------------|
| `macos-15` | darwin | arm64 |
| `windows-2022` | win32 | x64 |
| `ubuntu-latest` | linux | x64 |

Dependencies are cached between CI runs using `actions/cache` keyed on the build script hash.

## Clean Build

To start fresh, remove all build artifacts:

```bash
# macOS/Linux
cd freerdp-helper
bash build-freerdp.sh --clean
rm -rf build bundle/darwin bundle/linux

# Windows
cd freerdp-helper
powershell -File scripts/build-windows.ps1 -Clean
```

## Bundled libraries

| Library | Platforms | Line to follow |
|---------|-----------|----------------|
| OpenSSL | all | 3.5 long-term support, until April 2030 |
| FreeRDP | all | latest 3.x release |
| FFmpeg (H.264 decoding only) | macOS, Linux | latest release |
| zlib | Windows | latest release |
| cJSON (`src/cjson/`, copied into the repo) | all | latest release |

### Raising a version

1. Read every security advisory the project published since the current version, not only the ones in the new release's notes.
2. Download the source archive and take its SHA-256. Compare it with the checksum the project publishes, if there is one.
3. For OpenSSL, also check the `.asc` signature with `gpg --verify`. Take the signing key from OpenSSL's own website and compare the full fingerprint.
4. Change the version and the hash in `build-freerdp.sh` and `scripts/build-windows.ps1` together. When only build flags change, raise `DEPS_CACHE_REVISION` instead.
5. Run `npx vitest run scripts/__tests__/freerdp-build-pins.test.ts` and `bash freerdp-helper/tests/run-tests.sh`, then sign in through `scripts/gateway-test/` with the new helper.

### OpenSSL's settings folder

OpenSSL loads `openssl.cnf` and trusted certificates from a folder that is normally fixed when it is built. Only an administrator may be able to create it, because that file can name code to load. Conduit never creates or needs it, and the build scripts stop when the built OpenSSL reports anything else.

- **macOS:** `/Library/Conduit/ssl`
- **Linux:** `/etc/conduit/ssl`
- **Windows:** no folder. The build sets `OSSL_WINCTX=Conduit`, so OpenSSL reads its settings, engine and module folders from `HKLM\SOFTWARE\WOW6432Node\OpenSSL-3.5-Conduit`, which does not exist. The app passes the folder of the legacy provider in `OPENSSL_MODULES`.

## Troubleshooting

### macOS: "library not loaded" at runtime

The bundle script should handle this, but if you see dylib loading errors:
1. Run `otool -L bundle/darwin/conduit-freerdp` to check references
2. All non-system references should start with `@loader_path/`
3. Re-run `bash scripts/bundle-macos.sh` to fix

### Windows: CMake can't find Visual Studio

Run the build from a **Developer Command Prompt for VS 2022**, or ensure the "Desktop development with C++" workload is installed in VS Build Tools.

### Linux: "patchelf: command not found"

```bash
sudo apt-get install patchelf
```

### All platforms: Dependencies fail to build

```bash
# Clean and rebuild from scratch
bash build-freerdp.sh --clean  # or -Clean on Windows
bash build-freerdp.sh          # Rebuild
```

### Auto-build takes too long

The first build downloads and compiles OpenSSL + FFmpeg + FreeRDP from source (~10-20 min on macOS/Linux). Subsequent builds only recompile the helper binary (~5 seconds) since dependencies are cached.

### Shared dependency cache (macOS/Linux)

Local builds keep the compiled dependencies in one shared cache, reused by every checkout and worktree:

- macOS: `~/Library/Caches/conduit-freerdp/<versions>-<os>-<arch>/`
- Linux: `${XDG_CACHE_HOME:-~/.cache}/conduit-freerdp/<versions>-<os>-<arch>/`

`freerdp-helper/deps` is a symlink to that folder, so a new worktree only builds the helper binary (seconds, not 10-20 minutes). The cache also keeps spaces out of OpenSSL's install prefix: OpenSSL's shared-library link breaks on paths like `/Volumes/SSD Storage/...`.

- Concurrent builds from several worktrees wait on a lock instead of corrupting the cache.
- GitHub Actions keeps the deps in-tree (`freerdp-helper/deps/install`) for `actions/cache`.
- Set `CONDUIT_FREERDP_DEPS_DIR` to use a different location (it must not contain spaces).
- Every source archive (OpenSSL, FFmpeg, FreeRDP; on Windows OpenSSL, zlib, FreeRDP) is checked against a SHA-256 pinned next to its version in `build-freerdp.sh` and `scripts/build-windows.ps1`, and the build stops on a mismatch. When you raise a version, take the new hash from the project's published checksum where there is one (FreeRDP and OpenSSL publish `.sha256` files) and update both scripts together. FreeRDP stays at 3.21.0 or newer. `scripts/__tests__/freerdp-build-pins.test.ts` checks all of this.
- Changing versions or `DEPS_CACHE_REVISION` in `build-freerdp.sh` starts a fresh cache folder. Old folders can be deleted by hand.
- `deps/install/.conduit-deps-version` records the versions an install was built from (`build-windows.ps1` writes one too). A build that finds an install without a matching stamp, such as a GitHub Actions cache restored by its key prefix, deletes it and rebuilds, so a version bump always ships the new libraries.
- The bundle (`bundle/<platform>/.conduit-deps-version`) carries the same stamp. The dev app compares it with `build-freerdp.sh --print-stamp` (`build-windows.ps1 -PrintStamp` on Windows) at startup and rebuilds the helper when it differs.
- `bash build-freerdp.sh --clean` deletes the shared cache for every worktree.
- Orca worktrees build the helper during setup: `orca.yaml` at the repo root runs `npm install` plus the FreeRDP scripts, so RDP works on the first launch.
