# Sessions without a window

Type: research
Status: resolved
Blocked by: none

## Question

Conduit must keep agent sessions running from the tray with no window open. SSH and RDP already run in the main process. Web sessions are WebContentsViews attached to the main window, and VNC (noVNC) is bound to the renderer.

In Electron 44, can web and VNC sessions run, take input, and be screenshotted with no visible window? Compare these options:

- A hidden (never shown) BrowserWindow that hosts the views.
- Offscreen rendering (`webPreferences.offscreen`), including its effect on screenshots, frame rate, GPU use, and input.
- Moving VNC protocol work into the main process (for example with the existing `rfb2` dependency) and keeping noVNC only for display.

For each option, on macOS, Windows and Linux: does it work, does throttling or backgrounding stop it (`backgroundThrottling`, App Nap, occlusion), how does it hand over to a visible tab for manual takeover, and what changes in this codebase (name the files under `electron/services/web/`, `electron/services/vnc/`, `electron/main.ts`, and the renderer). Recommend one option per protocol, with evidence (docs, Electron issues, or a quick spike).

## Answer

**Recommendation.** VNC: move the RFB protocol into the main process with the rewritten `rfb2`, after a parity spike on real servers, and make the VNC view a frame viewer like RDP. Web: a dedicated hidden "session host" window owns every web view, with throttling off and a fixed size; the UI window adopts and returns views. On Windows, windowless agent web sessions use the Chromium engine. No offscreen rendering.

Key findings:

- The real blocker is code that ties sessions to the one UI window. Close-to-tray locks the vault and closes every session.
- VNC tools relay to the renderer and time out after 10 s with no mounted view. The renderer holds the VNC password.
- An agent-opened RDP session with no window never sends frames to a later window.
- The approval dialog auto-denies when there is no window.
- Electron says `sendInputEvent` needs a focused window. If strict, agent web input moves to DevTools-protocol input.
- Offscreen mode is fixed at creation, which blocks takeover.
- `getAllWindows()[0]` in the chat engine path breaks with a second window.

Not verified:

- Input and capture on hidden, detached or never-shown windows.
- Whether disabling throttling beats Windows occlusion and screen lock.
- macOS App Nap, and whether `powerSaveBlocker` stops it.
- Moving a view between windows.
- Linux Wayland and tray behavior.
- `rfb2` 1.x against real servers.

Findings: branch `research/sessions-without-a-window`, file `docs/research/sessions-without-a-window.md` (local branch, not pushed).
