# Dependency Upgrades — Tier 3 (Major Versions)

Last updated: 2026-12-21

## Overview

Major dependency upgrades to resolve remaining moderate vulnerabilities and modernize the stack.
**Result: 6 moderate vulnerabilities → 0 vulnerabilities.**

| Phase | Package(s) | From | To | Status |
|-------|-----------|------|-----|--------|
| 1 | xterm → @xterm/xterm, mcp/uuid | 5.x / 9.x | 6.0.0 / 11.x | Done |
| 2 | vite, @vitejs/plugin-react | 5.x / 4.x | 7.3.1 / 5.1.4 | Done |
| 3 | vitest | 2.x | 4.x | Done |
| 4 | react, react-dom, @types/react* | 18.x | 19.x | Done |
| 5 | eslint, typescript-eslint | 8.x / 7.x | 10.0.2 / 8.56.1 | Done |
| 6 | electron | 34.x | 35.7.5 | Done |
| 7 | electron, better-sqlite3, nan (override) | 41.10.4 / 12.8.0 / 2.26.2 | 44.4.5 / 13.0.3 / 2.29.0 | Done |
| 8 | electron (security patch) | 44.4.5 | 44.13.3 | Done |
| 9 | electron (security) | 44.13.3 | 45.8.2 | Done (open CVEs listed in Phase 9) |

## Verification Gate (after each phase)

1. `npx tsc --noEmit` + `npx tsc -p electron/tsconfig.json --noEmit`
2. `npx vitest run`
3. `npm run dev:electron` (smoke test)
4. Commit as rollback point

## Phase Details

### Phase 1: xterm rename + MCP uuid

- Replace `xterm` with `@xterm/xterm` (package rename, same API)
- Update CSS import paths from `xterm/css/xterm.css` to `@xterm/xterm/css/xterm.css`
- Update `ITheme` import from `xterm` to `@xterm/xterm`
- Upgrade `mcp/uuid` from 9.x to latest (import pattern unchanged)

### Phase 2: Vite 5 → 7 + plugin-react 4 → 5

- Explicit `build.target` in vite.config.ts overrides new defaults
- No breaking config changes expected

### Phase 3: Vitest 2 → 4

- Requires Vite >= 6 (Phase 2 prerequisite)
- Standard `defineConfig` from `vitest/config` — no breaking changes expected

### Phase 4: React 18 → 19

- Run `types-react-codemod preset-19` for useRef type changes
- No `forwardRef`, `defaultProps`, `propTypes`, or `ReactDOM.render` usage
- Compatible deps: react-markdown@10, zustand@5, @testing-library/react@16

### Phase 5: ESLint 8 → 10 (flat config)

- Create `eslint.config.js` (new flat config format)
- Replace `@typescript-eslint/eslint-plugin` + `@typescript-eslint/parser` with `typescript-eslint`
- Update lint script in package.json
- Zero runtime risk — only affects linting

### Phase 6: Electron 34 → 35

- Fix `console-message` event signature in `electron/ipc/menu.ts`
- Rebuild native modules: better-sqlite3, node-pty, koffi, ssh2, sharp
- Full production build verification required

### Phase 7: Electron 41 → 44

Electron 41 reached end of life on 2026-08-25. 44 is supported until 2027-03-02.

- `better-sqlite3` 12 → 13: 12.x does not compile against the V8 in Electron 42+. 13 uses N-API and ships prebuilds for every platform, so the same binary also loads in plain Node (the vault tests now run under Vitest).
- `overrides.nan` 2.26.2 → 2.29.0: older nan fails against the V8 in Electron 42+. electron-builder rebuilds the optional `cpu-features` (ssh2) and fails packaging when that build fails.
- `postinstall` runs `install-electron`: from Electron 42, `npm install` no longer downloads the Electron binary, and `stamp-electron-dev.cjs` needs it.
- Clipboard: Electron 44 made the main-process `clipboard` async (W3C `ClipboardItem`) and removed `availableFormats`/`readBuffer`. `electron/services/rdp/clipboard-files.ts` and `session.ts` were migrated. Every Electron clipboard call goes through `clipboardCall()`, which keeps the event loop awake and times out: on Linux the promises can stall until something wakes the main loop (electron/electron#54296, fixed in 44.5.0 by #54308; the wrapper stays as a harmless guard). The macOS file write now goes through Electron because the old osascript `writeObjects` dropped items on macOS 27. The Linux xclip write now ignores stdio; before, the forked xclip kept the pipe open, so every write blocked the main thread for 5s and reported failure.
- Web tabs use `webContents.navigationHistory` and the `did-start-navigation` details object (the old calls are deprecated).
- Linux: `roundedCorners: false` on the frameless transparent windows, since Electron 43 rounds frameless windows by default.
- CI and CONTRIBUTING move to Node 22 (Electron and better-sqlite3 13 require it).
- Linux native builds need GCC 13+ (or a Clang with `std::source_location`): the Electron 42+ V8 headers use an attribute placement GCC 12 rejects, which breaks nan addons such as `cpu-features` (electron/electron#53284). `ubuntu-latest` (24.04, GCC 13) is fine. On an older toolchain, set `CXXFLAGS=-UV8_DEPRECATION_WARNINGS` for that job.
- Accepted behavior changes: macOS 13+ is required (44), and the app asks for 13.5 or later because the agent helper's Node does (`mac.minimumSystemVersion` in `electron-builder.yml`); file dialogs without `defaultPath` open in Downloads (43).
- Follow-ups in the same pass: `sharp` 0.35.4 (fixes GHSA-rgj7-g3m4-5g8c) and `electron-builder` 26.16.1 (fixes `CSC_LINK` keychain signing on macOS 27, #10066; npm's `latest` tag still points at 26.15.x, so the range is pinned to `^26.16.1`). `scripts/afterPack.cjs` now drops other platforms' prebuilt native binaries (`scripts/prune-native-prebuilds.cjs`), which more than offsets Electron 44's larger framework.
- `safeStorage` sync methods are deprecated in 45 and removed in 46. Every caller now goes through `electron/services/secure-store/secure-store.ts` on the async API (`encryptStringAsync`, `decryptStringAsync`, `isAsyncEncryptionAvailable`), and `no-sync-secure-store.test.ts` fails if a sync call comes back. Checked on macOS with Electron 44.4.5: both APIs write the same `v10` format under the same Keychain key, each reads the other's bytes, so files saved by older builds open unchanged and nothing is migrated. When `decryptStringAsync` reports `shouldReEncrypt` (the OS store moved to a new key), the caller writes the newly sealed bytes back. `getSelectedStorageBackend` is not deprecated and is still used for the Linux keyring check.

### Phase 8: Electron 44.4.5 → 44.13.3 (security)

Web tabs load any site in a Chromium `WebContentsView`, so Chromium security backports reach users only through an Electron bump.

- 44.13.0 (Chromium 152.0.7977.169, Node 24.24.0) carries the backports for CVE-2026-147916 and CVE-2026-147941 (ANGLE, `patches/angle/cherry-pick-f42ad8acfff2.patch` and `cherry-pick-e844f408463a.patch`) and CVE-2026-148031 (GPU, `patches/chromium/cherry-pick-b60b30bf328e.patch`), plus every security backport since 44.4.5.
- CVE-2026-148058 (Network use after free, Chromium bug 580617849, rated Low by Chrome) has no backport in any 44.x or 45.x release as of 2026-12-17. Electron 46 is on Chromium 160, past the Chrome 159.0.8154.58 fix; revisit when 46 is stable.
- 44.13.1 and 44.13.2 add only patch files: three FFmpeg mov/opus demuxer fixes (Chromium bugs 567936264, 589666180) and two Blink layout fixes ("eagerly detach LayoutObjects on moveBefore() and slot moves", which covers CVE-2026-153307, Chromium bug 581885400). The Chrome 158 and 159 CVEs published 2026-12-16 that desktop Electron ships were already backported in 44.13.0, except CVE-2026-141800 and CVE-2026-141806 (FileSystem, Chromium bugs 576632066 and 569370393, rated Low by Chrome, 9.6 by CVSS, need the user to act on a crafted page). Neither bug ID is in any 44.x patch set; 45.8.1 (Chromium 156.0.8078.157) has both fixes in its base.
- 44.13.3 adds two patch files: V8 `cherry-pick-c00d450dc609` (CVE-2026-143945, critical use after free in `JSON.parse`, V8 bug 567483993) and FFmpeg `cherry-pick-69fcec9338cd` (Ogg demuxer, Chromium bug 589800522). The V8 bug reaches both the main process (Node runs on Chromium's V8) and any page in a web tab.
- Still open on 44.13.3: CVE-2026-155242 (FileAPI use after free, Chrome critical, Chromium bug 589815779) and CVE-2026-155243 (XSLT use after free, High, bug 573566109). Neither bug ID is in any 44.x patch set and the vulnerable code is in Chromium 152. 45.8.2 has the FileAPI fix in its base but not the XSLT fix.
- Same Node ABI (`NODE_MODULE_VERSION` 149), so native modules load unchanged. 44.5.0 to 44.13.3 has no breaking changes. Behavior fixes near code this app uses: draggable regions no longer apply under child `WebContentsView`s (#55819), macOS `autoUpdater` resumes downloads (#54204), and Linux re-added `WebContentsView`s stay on top (#54798).

### Phase 9: Electron 44.13.3 → 45.8.2 (security)

Chromium 152 → 156, Node 24.24.0 unchanged, `NODE_MODULE_VERSION` 149 → 150 (native modules are rebuilt by `postinstall`). Chromium 156 is an Extended Stable branch: Google backports High and Critical fixes to it, but usually not Medium and Low ones.

- **Fixed by the move:** CVE-2026-155242 (FileAPI, critical), CVE-2026-141800 and CVE-2026-141806 (FileSystem). Every CVE that 44.13.3 had patched at High or Critical is patched or in the base of 45.8.2 too.
- **Not fixed in any 45.x:** CVE-2026-155243 (XSLT use after free, High) and CVE-2026-148058 (HTTP/2 session use after free, rated Low). For the first, the app turns XSLT off for every page (`electron/services/web/disabled-blink-features.ts`). It needs both feature names: with only `XSLT` off, a page that calls itself a public alert (a CAP `<alert>` root) still runs it. Remove the switch once the Electron in use has the libxslt fix. The second has no mitigation here: the only one is turning HTTP/2 off for all pages.
- **Lost by the move:** Electron 44.13.3 carried its own backports for some Medium and Low CVEs that Google did not merge to 156: CVE-2026-131051, 130959, 130992, 130953, 121164, 121216, 121237, 121099, 121067, 131086 and 130958, plus 121065, 121171 and 121200 in DevTools. The next major version has them in its base.
- **Breaking changes:** none needs a code change. The sync `safeStorage` calls are deprecated (Conduit uses only the async ones), sandboxed preload scripts lost some globals (ours imports only `electron`), and windows opened by `window.open` are sandboxed (ours are all denied; web tabs open a new tab).
- **Untrusted certificates:** `certificate-error` now fires on the page and then on `app`. Answering inside the page's listener frees the URL the second event reads, which can crash the app, so Conduit answers with `setImmediate` (`electron/services/web/manager.ts`); a promise or `process.nextTick` is still too early. The live scenario `untrusted-certificate-site` (`npm run verify:trust`) guards it. It can be simplified once Electron converts the URL before the first event (electron/electron#55799; #56087 and #56153, both open on 2026-12-30).
- **Trace files:** `contentTracing` now writes only Perfetto protobuf. The app does not use it; the live chat speed scenario traces over the DevTools protocol instead.
- **Saved secrets** (sign-in, team key, automatic unlock, Quick Unlock, sealed history, cookies) open in both directions between 44.13.3 and 45.8.2, checked in CI on Windows with DPAPI and on Linux with a GNOME keyring. On macOS only the file format is checked, with Chromium's stand-in key. Not checked: a signed update against the real macOS Keychain, KWallet, and the Linux secret portal. Site data that web pages keep in IndexedDB may not survive a downgrade, because new stores use another format.
- **No key at a start (same in 44 and 45):** the OS can give Electron no key while `isAsyncEncryptionAvailable` still says true. Electron asks again only at the next start. `readKeyStore` seals a test text to find out and answers `no-key`: nothing new is saved in that run, and what was sealed before is kept.
  - macOS (a denied Keychain prompt): sealing fails, and opening says "temporarily unavailable".
  - Linux (a keyring that is locked, cancelled or not running): Chromium seals with a public key instead (tag `v10`; a keyring key gives `v11`), and `getSelectedStorageBackend` still names the keyring. Conduit up to 1.0.0 saved secrets that way. A sign-in, team key, automatic unlock or paired phone link sealed so is now removed at a start with no keyring key. At a start with one, each is sealed again when it is read. The pinned identity keys, the agent settings key and the saved chat keys are left until then, never removed.
  - Windows (DPAPI can't open the saved key, such as after an administrator resets the Windows password): Chromium makes a new key and saves it over the old one before the app runs, so what was sealed before never opens again. The app can't prevent that; it reads as damaged.
- WebView2 tabs on Windows run on Edge's engine, so neither this upgrade nor the XSLT switch covers them.
- **Next, Electron 46:** the sync `safeStorage` calls are gone (nothing to do), `capturePage` images carry the display's scale factor (check the sizing in `electron/services/web/manager.ts`), and Node moves to 26.

## Rollback

Each phase is committed separately. To rollback any phase:
```bash
git revert <commit-hash>
npm install
```

---

## Upgrading Electron — macOS Local Network Permission

**Electron is pinned to an exact version in `package.json` on purpose. Do not restore the caret range.**

macOS identifies an app for the Local Network permission partly by a fingerprint (`LC_UUID`) baked into the main executable at `Contents/MacOS/Conduit`. That executable is the prebuilt Electron launcher stub — electron-builder only copies, renames, and signs it, and signing cannot alter the fingerprint. Every app built from the same Electron version therefore ships the same stock UUID.

`scripts/afterPack.cjs` rewrites that UUID to a value derived from `com.conduit.app` before electron-builder signs, and `scripts/stamp-electron-dev.cjs` does the same for the npm Electron.app using `com.conduit.app.dev`. The grant then follows Conduit (or Conduit Dev), not the Electron version.

Verified: Electron `41.0.3` produces `4C4C4450-5555-3144-A175-A5A5EB513DF3`; Electron `41.10.4` produces `4C4C4461-5555-3144-A1D9-15C795D7EB04`; Electron `44.4.5` produces `4C4C44F8-5555-3144-A1B8-270B7145EDA0`; Electron `44.13.0` produces `4C4C4481-5555-3144-A121-8523BF416D97`; Electron `44.13.2` produces `4C4C4485-5555-3144-A11B-77CEBBDC4941`; Electron `44.13.3` produces `4C4C44A7-5555-3144-A134-F395154C59C7`; Electron `45.8.2` produces `4C4C44EA-5555-3144-A18B-FB95772BC9D4`. Without the rewrite, a patch-level Electron bump is enough to change the identity.

When the fingerprint changes, macOS can treat the build as a different program. The app disappears from System Settings › Privacy & Security › Local Network, and there is no supported way to reset that permission or put the entry back by hand.

### Why the caret was dangerous

`^41.0.3` let any unrelated `npm install` float the resolved version inside the lockfile. Because CI runs `npm ci`, whatever the lockfile says is what ships. That turned "someone bumped an unrelated dependency" into "every macOS user must re-grant local network access" — with no one intending it.

### Procedure for an intentional Electron upgrade

1. Change the exact version in `package.json`, run `npm install`, and confirm the lockfile moved.
2. Confirm the fingerprint actually changed, so you know a re-prompt is expected:
   ```bash
   dwarfdump --uuid node_modules/electron/dist/Electron.app/Contents/MacOS/Electron
   ```
3. Ship the Electron bump **on its own**, never bundled with changes to local network handling — otherwise a failure cannot be attributed.
4. Verify recovery on a **fresh macOS user account** (the permission is stored per user, so a new account is the only clean slate — see below). Install, launch, and confirm the consent alert appears and Conduit lands back in the Local Network list.
5. Call it out in the release notes: macOS will ask for local network access again.
6. Check that saved secrets still open. Run the `.github/workflows/test-windows.yml` workflow on the branch: it builds, packages and starts the app on Windows, Linux and macOS, and opens secrets sealed by the released version with the new one (`scripts/upgrade-check/run.mjs`), then the reverse. On macOS that check uses a stand-in key, so also update a signed release build on a spare Mac account and see that sign-in, automatic unlock and Quick Unlock still work.

### Why a fresh user account is the only test

Apple provides no way to reset this permission to undetermined on macOS (FB14944392). `tccutil reset LocalNetwork` does nothing, because the grant is not stored in TCC at all — it lives in Network Extension path rules under `/Library/Preferences/com.apple.networkextension*.plist`. A new user account, or a VM snapshot, is the only supported clean slate.

### What the app already does

`electron/services/local-network.ts` requests the permission on every macOS launch, so a build whose identity changed asks again at startup instead of failing silently on the user's first connection. That is the recovery path an Electron upgrade depends on — keep it working.

### Open question

Whether macOS keys this permission on `LC_UUID` or on the code signature hash (`cdhash`) is not documented publicly. The cdhash changes on **every** Conduit release, because version strings and asar integrity hashes feed into it. If cdhash is the key, every release is an identity change and pinning Electron only reduces the problem rather than removing it. The afterPack UUID rewrite removes the Electron-version collision; treat the launch-time request as the load-bearing mitigation either way.

Inference, not a documented statement: TN3179 says the grant is tracked by the code signature plus a unique main-executable UUID, and TN3127 says a Developer ID build's designated requirement is bundle id + team. Together that points to designated requirement + UUID rather than cdhash for signed releases. Because the rewritten UUID is identical on Electron 41.10.4 and 44.4.5 (`0177DA8E-FF3E-55D1-A666-1DF772DBA853`), the 44 upgrade may not re-prompt at all. Only the fresh-account test settles it.
