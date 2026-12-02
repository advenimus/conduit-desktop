# Windowless session spikes

Type: task
Status: resolved
Blocked by: none

## Question

AFK task. Run the throwaway per-OS tests listed in section 8 of the Sessions without a window research and record what works:

- A hidden host window: page keeps running, `capturePage` and `sendInputEvent` work with no focus, compared with DevTools-protocol input.
- VNC in the main process with the rewritten `rfb2`, against real servers (macOS Screen Sharing, a Windows VNC server, Linux x11vnc or TigerVNC).
- Windows native occlusion and screen lock, including the WebView2 helper under a hidden owner.
- macOS App Nap after time hidden, with and without `powerSaveBlocker`.

This effort is planning by default, so the spike code is throwaway. It lives on its own local branch, is never pushed, and is never merged. The answer records the results per OS and anything that changes the recommendation in Sessions without a window.

## Answer

Run on 2026-12-02 on this Mac only (macOS, Apple silicon, arm64 Electron 44.4.5 from `node_modules`, Chromium 152). Throwaway scripts and raw logs live outside the repo in the session scratch folder `windowless-spike/` (`main.js`, `page.html`, `out-*.log`, `out/<mode>/results.json` and PNGs). Nothing was pushed and no spike branch was made, since the code never entered the repo.

### What was run

- A standalone Electron main script, launched directly with a throwaway `--user-data-dir`. The real Conduit app was not started.
- A local test page: a button (counts clicks and trusted clicks), a text input (counts trusted key presses), a counter that ticks every 100 ms, and a `requestAnimationFrame` counter. Colored blocks let the script check pixels in each capture.
- Each case checked: page loads; tick rate over 5 s; `capturePage()` twice (pixel check plus a changing counter); `sendInputEvent` mouse click, key press and `insertText` with no focus; DevTools-protocol input (`webContents.debugger`, `Input.dispatchMouseEvent`, `Input.insertText`, `Page.captureScreenshot`).
- Modes: `hidden` (never-shown host windows), `capfix` (what makes capture work), `detached` (views in no window), `reparent`, `tray` (Dock hidden, Tray icon, then zero windows), `long` (one 5 minute soak), `vnc`.
- No focus at any point: `BrowserWindow.getFocusedWindow()` was null and `document.hasFocus()` was false in every hidden case.

### Key finding first

`webPreferences: { backgroundThrottling: false }` on the window and the view is **not enough** for a never-shown window. The page still reports `hidden`, timers run at about half speed, animation frames stop, and `capturePage()` fails with "Current display surface not available for capture". Calling `webContents.setBackgroundThrottling(false)` **at runtime, after load** fixes all three: full timer speed, frames painting, and repeatable captures. A DevTools `Page.captureScreenshot` also unlocks capture. `capturePage` options `stayHidden`/`stayAwake`, `invalidate()`, mouse input, `beginFrameSubscription` and attaching the debugger alone did not.

### 1. Hidden, never-shown host window with a WebContentsView

| Check | Default | webPreferences no-throttle only | + runtime `setBackgroundThrottling(false)` | `paintWhenInitiallyHidden: false` |
|---|---|---|---|---|
| Page loads | pass | pass | pass | pass |
| Keeps running (5 s) | throttled: 1 tick/s, 0 frames | partial: about 5.5 ticks/s, 0 frames | pass: 50/50 ticks, frames run | timers ok with runtime call, no frames |
| `sendInputEvent` click, key, `insertText`, no focus | pass, `isTrusted` true | pass | pass | pass |
| DevTools-protocol input | pass | pass | pass | fail: `Page.captureScreenshot` hangs |
| `capturePage` correct image | fail ("surface not available") until a DevTools screenshot forced a frame | same as default | pass: correct pixels, counter current, about 5 ms, repeatable | fail: hangs (8 s timeout) |
| 5 minute soak, Dock hidden | fail: after about 60 s timers drop to about one tick per minute; capture never works | not soaked | pass: 10 ticks/s for all 300 s, all 11 captures correct, input works at 0, 120 and 300 s | not soaked |

- The documented note that `sendInputEvent` needs a focused window is stale for this case. Trusted clicks, key presses and `insertText` all landed in never-focused, never-shown windows.
- Electron docs say no-throttle keeps `visibilityState` "visible". Observed: it stays `hidden` until the first input or capture, then flips to `visible`. Pages that check visibility may act differently at first.
- A view set to 0x0 bounds inside the hidden host still captured fine, at its old 800x600 size.

### 2. WebContentsView not attached to any window

| Check | Result | Evidence |
|---|---|---|
| Page loads, zero windows exist | pass | `getAllWindows().length` 0 |
| Keeps running | pass with runtime call (50/50 ticks, 10/s for the full 5 minute soak); default throttled to 1/s | `detached` and `long` logs |
| `sendInputEvent`, no focus | pass | trusted click and keys, input value `axyz` |
| DevTools-protocol input | pass | input value ends `bcdp` |
| `capturePage` | **fail**: first capture after the runtime call works, every later `capturePage` and DevTools screenshot hangs | soak: 1 good capture, then 10 timeouts |
| Removed from a window (what Conduit's `hideSession` does today) | **fail** the same way: one capture, then hangs | `E_removedFromHost` |

So a detached view can run a page and take input, but it cannot be screenshotted reliably. This also suggests Conduit's current MCP screenshot of a background web tab (detached by `hideSession`) is unreliable today. Inferred from this spike, not tested in the app.

### 3. Moving a view from the hidden host to a visible window and back

| Check | Result | Evidence |
|---|---|---|
| Same page instance survives both moves | pass | random page marker unchanged, counter kept counting (25 ticks during the visible stage, 32 after the move back) |
| Form and storage state | pass | input text and `localStorage` kept. Cookies not testable on a `file://` page |
| Resize | one `resize` event per move (800x600 to 800x572 and back) | |
| Input and capture while in the visible window (shown with `showInactive`, not focused) | pass | |
| Back in the host: run, capture, input, DevTools input | pass | captures correct and repeatable |

### 4. VNC in the main process

| Check | Result | Evidence |
|---|---|---|
| `rfb2` resolvable | no: `MODULE_NOT_FOUND` in the repo, `mcp/`, `appwrite/` and the global npm folder. Not installed, per the rules. The repo has `@novnc/novnc` 1.6.0 | `vnc` log |
| Server on this Mac | macOS Screen Sharing was already on (port 5900 open, `com.apple.screensharing` enabled). No settings changed | |
| Hand-written RFB handshake from the Electron main process | pass for connect and version exchange. Server said `RFB 003.889` and offered security types 30, 33, 36, 31, 32, 2, 35 (Apple types plus 2 = VNC password). The script stopped there and sent no credentials | `rfbHandshake` entry |
| Login, framebuffer, input, clipboard | **unverified**: no credentials used, and `rfb2` is not available | |

So a Node socket in main reaches the Mac's VNC server fine. The Apple-specific login (type 30 or 33) is the part a main-process client must handle. That is still to be tested with `rfb2` and a test account.

### 5. Tray-only state (Dock hidden, Tray icon, no visible window)

| Check | Result |
|---|---|
| Hidden host plus runtime call, Dock hidden | pass on every check (same as item 1) |
| Hidden host, default settings, Dock hidden | same failures as item 1 default |
| Zero `BrowserWindow`s, detached view only | runs and takes input. Capture works once, then hangs (same as item 2) |
| Destroying the host windows | views and pages survive the destroyed host (`isDestroyed()` false). They then behave like detached views: run and take input, but capture hangs |

### App Nap

- In the 5 minute soak (Dock hidden, no visible window), main-process timer lag stayed at 1 to 2 ms (max 18 ms). Non-throttled pages kept 10 ticks/s the whole time, both before and after `powerSaveBlocker.start('prevent-app-suspension')` at 150 s. No App Nap effect seen.
- The default-throttled page fell to about one tick per minute after about 60 s, with or without the blocker. That is Chromium's own hidden-page throttling, which the blocker does not stop.
- Caveats: only 5 minutes. The binary was started from a shell, not opened through Finder, so macOS may treat it differently from a packaged, signed Conduit. `taskinfo` needs root, so the App Nap flag itself was not read. Longer soaks (30 min, 2 h) are not done.

### Not verified

- **Windows**: nothing tested here. Native occlusion, locked screen, other virtual desktops, the WebView2 helper under a hidden owner, and whether the runtime throttling call behaves the same.
- **Linux (X11 and Wayland)**: nothing tested here. Never-mapped window capture, compositor behavior, tray support.
- **macOS**: soaks past 5 minutes; a packaged and signed app; screen lock, sleep and wake; a window covering the host; a real site instead of a local page; cookies (`file://` has none); VNC login, frames and input; `rfb2` itself.

### Recommended design, given these results

1. **Web: keep option D (a dedicated hidden session host window), with one change.** After every load, call `webContents.setBackgroundThrottling(false)` on each session view, and on the host's own webContents. The `webPreferences` flag alone is not enough. Do not use `paintWhenInitiallyHidden: false`.
2. **A session view must always live in some window.** It sits in the host when not on screen, and moves to the UI window when shown. Never leave it detached, since detached views cannot be captured reliably. That means changing today's `hideSession` / `hideAllSessions` / `captureAndHide` to hand the view back to the host instead of removing it. Moving a view between windows keeps page state, as shown in item 3.
3. **Keep `sendInputEvent` for agent input.** It works with no focus and gives trusted events. DevTools-protocol input is not needed on macOS. Keep it as a fallback idea for Windows until tested there.
4. **Have a fallback for capture.** If `capturePage` throws "surface not available", run one DevTools `Page.captureScreenshot` (it forces a frame), then retry. Put a timeout on every capture so a stuck surface cannot hang an agent call.
5. **The host window must outlive the UI window.** Destroying the host does not destroy its views, but leaves them detached, so they cannot be captured.
6. **VNC: option C (main process) still looks right**, since a plain Node socket connects fine. Next step is an `rfb2` spike with a test login against Screen Sharing (Apple security types) and the Windows and Linux servers.
7. `powerSaveBlocker` made no difference in 5 minutes. Keep it as cheap insurance until a long soak on a packaged build says otherwise.
