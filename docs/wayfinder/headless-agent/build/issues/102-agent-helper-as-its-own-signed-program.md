# 102: The app cannot run as plain Node; the agent helper is its own signed program

**What to build:** Decided by the owner on 2026-12-03 (D19 in the build README). The Conduit program can no longer be started in plain Node mode by another program, so nothing outside Conduit can borrow its identity to read Conduit's Keychain item (finding 061). The agent helper (the MCP server) ships as its own small program, signed on its own, and every place that launches it today with the Conduit program plus `ELECTRON_RUN_AS_NODE` launches the helper instead: native chats (Claude and Codex), terminal chats, outside agents' config, and the dev build. The helper never gets Conduit's Keychain access.

**Blocked by:** None (can start immediately)

**Status:** done (built 2026-12-03 on `build/102-agent-helper-signed`)

## How the helper is built

Options weighed for a Node program shipped inside the app on three platforms:

- **Node single executable application (chosen).** The MCP server (`mcp/src`) is bundled with esbuild into one CommonJS script and injected with postject into the official Node 24.22.3 binary for each platform (`scripts/agent-helper/`). Node is pinned by version and by the SHA-256 of each download from the release's SHASUMS256.txt; downloads are cached in `~/.cache/conduit-build` (or `CONDUIT_BUILD_CACHE`). The SEA config sets `execArgvExtension: "none"` and an empty `execArgv`, so `NODE_OPTIONS` and command-line Node options are ignored: the helper runs only its own script (verified on macOS and in a Linux x64 container; the default config does run `NODE_OPTIONS --require`, so the setting is what matters). Node 24 is the major Electron 44 ships (24.21.0), so the server runs on the same Node line as before. Cost: about 120 MB per platform before compression.
- **A plain Node runtime plus `mcp/dist`.** Same size, no bundling, but it ships a general Node interpreter signed with Conduit's Team ID that runs any script it is given. Not chosen.
- **`utilityProcess`.** Cannot serve outside programs: Claude Code, Codex and outside agents start the server themselves. Not usable for the server; used for node-pty's Windows helper (below).
- **A small native stdio-to-socket bridge.** Would need the MCP server moved into the main process. Far larger. Not chosen.

On macOS the build script ad-hoc signs the helper with its own identifier `com.conduit.agent-helper`, the hardened runtime and `build/entitlements.agent-helper.plist` (only `com.apple.security.cs.allow-jit`: no Keychain group, no `disable-library-validation`, no `get-task-allow`, no DYLD variables). electron-builder's `mac.sign` hook (`scripts/mac-sign.cjs`) re-signs it with the release identity and the same identifier and entitlements, then checks the signature; `afterPack` checks it is in the bundle on every platform and its signature on macOS. Windows and Linux helpers are built from the same script (`npm run build` builds the host's; `--shipped` builds all three; a macOS helper can only be built on macOS). The Windows helper is not signed, like the rest of the Windows app; injecting into `node.exe` leaves Node's own Authenticode signature invalid.

Every launch path starts the helper: Claude and Codex chats, terminal chats and in-app agent folders (`.mcp.json`, `.codex/config.toml`), the agent instruction files, the MCP setup dialog, `scripts/install-mcp.sh`, the README, and Conduit's entry in `~/.claude.json` (entries that started a Conduit program as Node are rewritten to the helper on startup). `mcp/dist` and `mcp/node_modules` still ship so released setups that run `node .../resources/mcp/dist/index.js` keep working with the user's own Node. The live harness's MCP client and the chats suite use the helper too.

Blast radius found and fixed: Electron's `child_process.fork` in the main process starts the app's own program as Node. The only runtime user is node-pty on Windows (ConPTY kill asks a forked `conpty_console_list_agent` for the console's processes). With the fuse off that fork would start a second Conduit, which raises the main window and leaves the shell's child processes running. `patches/node-pty+1.1.0.patch` starts that agent as an Electron `utilityProcess` in the main process (plain `fork` elsewhere) and falls back to killing the shell alone if it cannot start. No other runtime dependency forks or spawns `process.execPath` (searched the 295 production packages).

## Checks

- [x] Tests written first: `electron/services/ai/__tests__/conduit-mcp-launch.test.ts`, `scripts/__tests__/agent-helper-plan.test.ts`, `scripts/__tests__/mac-sign.test.ts`, `scripts/__tests__/no-run-as-node.test.ts`, `scripts/__tests__/node-pty-console-list.test.ts`, `scripts/__tests__/agent-helper-built.test.ts`, migration tests updated in `electron/services/__tests__/mcp-migration.test.ts`.
- [x] Packaged macOS build: the Conduit program refuses to run as Node. `CONDUIT_ENV=production npm run build`, then `electron-builder --mac --arm64 --dir`, signed locally with the owner's Developer ID (no timestamp, not notarized, not published). `@electron/fuses read`: `RunAsNode is Disabled`. On a scratch copy with a probe app in place of `app.asar` (renamed `ConduitProbe102`, identifier `com.conduit.probe102`, re-signed with the same identity), `ELECTRON_RUN_AS_NODE=1 <exe> script.js` started the app and the script never ran.
- [x] The helper is built for macOS, Windows and Linux; on macOS it is signed and checked in the build (`[mac-sign] agent helper signed as com.conduit.agent-helper with its own entitlements`; `codesign -d -r-`: designated requirement `identifier "com.conduit.agent-helper" ... leaf[subject.OU] = JBTB5G7DRQ`, entitlements only `allow-jit`). The linux-x64 helper ran in an x64 container: `--version`, MCP handshake, 79 tools, `NODE_OPTIONS` ignored. The win32-x64 helper is built (PE32+) and not run here.
- [x] Every launch path uses the helper; `scripts/__tests__/no-run-as-node.test.ts` fails if the fuse is on, if any code, script or setup command names `ELECTRON_RUN_AS_NODE` (except the migration that replaces old entries), if the main process uses `child_process.fork`, or if `process.execPath` is used for anything but the `conduit://` link handler.
- [x] The helper cannot read the app's Keychain item (finding 061's method, Developer ID build): the probe app created its own `ConduitProbe102 Safe Storage` item with `safeStorage` (sealed `v10`) and read it (0). A test copy of the helper, built and signed exactly like the real one (same designated requirement, checked), added and read its own item (0, 0) and was refused the app's item with no dialog (`-25293`). Both items were deleted afterwards (`-25300`), and the probe's files and LaunchServices entry removed. Conduit's own item was never named.
- [x] Live suites `mcp chats external-agents smoke`: `RESULT: PASS in 274.2s`, 38 scenarios, on the dev build, which now builds and uses the helper (`npm run build:agent-helper` runs in `npm run build`, `dev:electron` and the harness's build). The chats suite checks each chat's tool server is the device's agent helper and starts with no Node.js on PATH; every MCP scenario's client runs through the helper. The packaged, Developer ID signed helper also completed an MCP handshake (79 tools) with no Node.js on PATH and ignored `NODE_OPTIONS`.

## What the owner checks with the beta

macOS (signed and notarized CI build):
1. `npx @electron/fuses read --app /Applications/Conduit.app`: `RunAsNode is Disabled`.
2. `codesign -dv --entitlements - /Applications/Conduit.app/Contents/Resources/agent-helper/conduit-mcp`: identifier `com.conduit.agent-helper`, `flags=...(runtime)`, entitlements only `com.apple.security.cs.allow-jit`; `spctl -a -t exec -vv` on it says accepted, Notarized Developer ID.
3. A Claude chat and a Codex chat each use a Conduit tool; the MCP setup dialog's command, pasted in Terminal, gives Claude Code working tools.
4. An old `~/.claude.json` `conduit` entry that ran `Conduit` with `ELECTRON_RUN_AS_NODE` is rewritten to the helper after the first launch (a `.conduit-backup-*` file is left next to it).

Windows VM:
1. Install the beta; the MCP setup dialog shows `...\resources\agent-helper\conduit-mcp.exe`; a Claude chat and a Codex chat use a Conduit tool; `conduit-mcp.exe --version` in PowerShell prints `conduit-mcp 0.1.0`.
2. Open a terminal, start `ping -t localhost` in it, close the tab: the ping process ends within a few seconds, the main window does not come to the front, and no second Conduit appears (this is node-pty's console list helper running as a utility process).
3. Windows Defender or SmartScreen does not block `conduit-mcp.exe` (it is unsigned, and Node's own signature is no longer valid after injection).

Linux VM (AppImage and deb):
1. A Claude chat uses a Conduit tool; `resources/agent-helper/conduit-mcp --version` prints `conduit-mcp 0.1.0`.
2. AppImage: the setup dialog's path points into the AppImage's mount folder, which changes on each launch. This was already so for the old command; outside agents need the deb or an extracted AppImage for a lasting path.
