# 057 and 058 findings: Windows and Linux with no window, from the docs

Answers for spikes [057](../issues/057-spike-windows-without-a-window.md) (Windows) and [058](../issues/058-spike-linux-without-a-window.md) (Linux), written 2026-12-07 while building [075](../issues/075-windows-and-linux-running-without-a-window.md). No Windows or Linux machine was available, so per D13 nothing here was run on either system. Every answer comes from a primary source read for this note: Electron 44.4.5's own typings (`node_modules/electron/electron.d.ts`), Electron's docs and C++ source, Chromium's source, libuv and Node source, Microsoft Learn, and the freedesktop specs.

**Tags.** Verified from source: the source was read and says so directly. Unproven: the source does not settle it, or it depends on the machine; the owner's checklist at the end covers it.

## Short answer

- **Windows web sessions with no window:** they now wait in the same never-shown session host window as on macOS. Electron's docs say a hidden window's pages are not throttled when background throttling is off, and a capture counts the page as visible. Whether Windows' own occlusion or the lock screen still stops a capture is unproven; the capture timeout and the one DevTools retry already cover a page that will not draw.
- **WebView2 with no window:** it cannot work. The WebView2 helper draws into the main window's handle (`--hwnd`), so an agent's page opened with no window always uses Chromium. Verified from source.
- **Tray and start at login on Windows:** both are supported by Electron on Windows. Verified from source. The menu is the macOS one without headers and second lines, which Windows menus do not have.
- **Key storage on Windows:** DPAPI. It protects against other Windows accounts, not against other programs of the same user. Verified from source.
- **The named pipe:** another standard Windows account can only read it, so it cannot send a request, with or without "Allow external agents". Verified from source. An elevated administrator can; that is outside what an app can stop. Two weaknesses are listed below (the pipe name is shared by every account, and another account could take it first).
- **Linux tray:** Electron shows a StatusNotifierItem when a status notifier host is registered, else falls back to a GTK icon that works only on X11 with an XEmbed tray. Verified from source. GNOME without the AppIndicator extension shows none, so there closing the window minimises it instead of hiding it.
- **Linux start at login:** Electron has none on Linux, so Conduit writes a desktop autostart entry. Verified from source.
- **Linux secret store:** libsecret or KWallet when the desktop has one; otherwise Electron's `basic_text` store is plain text in effect, and ticket 104 already saves nothing secret there. Verified from source.
- **Capture of a never-shown window on X11 and Wayland:** unproven. The docs do not say; it needs the VM.

## Windows (057)

### How do occlusion and screen lock affect hidden web sessions?

- **What the docs say.** Electron's BrowserWindow docs, Page visibility: "On other platforms [than macOS], the visibility state will be `hidden` only when the window is minimized or explicitly hidden with `win.hide()`", and "If `backgroundThrottling` is disabled, the visibility state will remain `visible` even if the window is minimized, occluded, or hidden." `webContents.capturePage` docs: "The page is considered visible when its browser window is hidden and the capturer count is non-zero." Verified from source.
- **What Conduit does.** The session host window is created with `backgroundThrottling: false`, and every page in it has throttling turned off again after every load (the runtime call is what lifts it, found on macOS in 067). Every capture has a 5 second timeout and retries once after drawing one frame through the DevTools screenshot. Verified from code.
- **What is not known.** Whether Chromium on Windows still treats a never-shown window as occluded for drawing, and whether the lock screen stops captures, is not in the docs. Unproven: checklist W3 and W4.

### Does the WebView2 helper work under a hidden owner window?

- **Answer.** No, by design. `electron/services/web/webview2-session.ts` passes the main window's native handle to the helper (`--hwnd=`), which draws its page inside that window. With the main window hidden or gone there is nothing to draw into. Verified from code.
- **What 075 does.** An agent's `web_session_create` always opens the page in Chromium, whatever engine is asked for or set as default (test: "a web page the agent opens with no window uses the built-in Chromium engine, whatever engine is asked for or set"). Web sessions the user opens from an entry still follow the entry's engine; when the window then closes, a WebView2 page is hidden through its helper as before. Whether a WebView2 page the user opened keeps running while the window is closed is unproven: checklist W5.

### Do the tray and start at login work?

- **Tray.** Electron's typings: `tray.setTitle` is macOS only; `popUpContextMenu` and the `right-click` event are macOS and Windows; `setContextMenu`, `setToolTip` and `click` work everywhere. Menu items of type `header` and the `sublabel` option are macOS 14 and up only (Electron's menu-item docs). Notification `actions` and the `action` event are macOS and Windows. Verified from source.
- **What 075 does.** The same menu as macOS: on Windows the headers are plain disabled lines, a row reads "chat: what it wants", what Quit stops is the disabled line above Quit, and the waiting count is in the tooltip. A left click shows the window and a right click pops the menu, as the shipped Windows build already did. Notifications offer Once, Deny and Open chat as on macOS.
- **Start at login.** `app.setLoginItemSettings` writes a value under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, named by `name` or else the app user model id. Electron's own source (`shell/browser/browser_win.cc`) shows `getLoginItemSettings().openAtLogin` reads only the value named by the app user model id, while `executableWillLaunchAtLogin` matches any Run value for this program's path that is enabled in Task Manager. Verified from source. Conduit names the value after the build ("Conduit", or "Conduit Dev" for the dev build, which shares the app user model id) and reads the switch from `executableWillLaunchAtLogin`.
- **Unproven:** that toasts with buttons show on an unpackaged dev build (they need the app user model id on a Start menu shortcut, which the installer makes). Checklist W6 and W7.

### How strong is key storage, given any same-user process can read it?

- **Answer.** Electron's safeStorage docs: on Windows "Encryption keys are generated via DPAPI", and quoting Microsoft, content "is protected from other users on the same machine, but not from other apps running in the same userspace." Verified from source. So on Windows any program running as the same user can open what Conduit seals, with no prompt; macOS at least ties the Keychain item to the app (and 061 showed the run-as-Node gap there). Ticket 104's rule treats DPAPI as usable, which matches D13 ("Windows through the OS store"). Nothing in 075 changes key storage.

### The named pipe and other Windows accounts

- **How the pipe is made.** `electron/ipc-server/server.ts` listens on `\\.\pipe\conduit` (`conduit-dev` for the dev build) through Node's `net` with `readableAll: false, writableAll: false`. Node calls `uv_pipe_chmod` only when one of those is true (`lib/net.js`), and libuv creates every instance with `CreateNamedPipeW(..., NULL)`, no security attributes (`src/win/pipe.c`). Verified from source.
- **What the default allows.** Microsoft Learn, Named Pipe Security and Access Rights: with no security descriptor "The ACLs in the default security descriptor for a named pipe grant full control to the LocalSystem account, administrators, and the creator owner. They also grant read access to members of the Everyone group and the anonymous account." Verified from source.
- **So another account is refused.** A standard account may only read, so it can never send a request. libuv's client tries read and write, then read with `FILE_WRITE_ATTRIBUTES`, then write with `FILE_READ_ATTRIBUTES`; read access alone grants none of those, so the agent helper run by another account gets access denied. "Allow external agents" is checked per request after a connection is made, so it never widens who may connect. Verified from source; the live check is W8.
- **Administrators.** The default grants full control to administrators. Under User Account Control an administrator's programs run with a filtered token unless elevated (Microsoft Learn, "How to disable User Account Control": "By default, this filtered token is used to run the user's programs"), so only an elevated program of another administrator gets in. An elevated administrator can already read any process's memory, so no app can stop that. Verified from source; checklist W9.
- **Pinned in code.** `electron/ipc-server/listen-access.ts` holds the rule (never readable or writable by all; a Unix socket is made `0600`), with tests in `listen-access.test.ts`, at 100 percent mutation.

## Linux (058)

### Does capture of a never-shown window work on X11 and on Wayland?

- **Unproven.** Electron's docs say the same as for Windows (a hidden page is visible to a capture, background throttling off keeps it running), but nothing about never-shown windows under Wayland compositors. The session host is now used on Linux too, with the same timeout and DevTools retry. Checklist L4 and L5.

### Which desktops show a tray, and what happens on those that do not?

- **How Electron's tray works on Linux.** `shell/browser/ui/tray_icon_linux.cc`: D-Bus StatusNotifierItem first; if that fails, a GTK status icon (XEmbed, X11 only). Chromium's `status_icon_linux_dbus.cc` decides D-Bus is usable when the name `org.kde.StatusNotifierWatcher` has an owner and its property `IsStatusNotifierHostRegistered` is true. On Linux the `click` event means "activation", and only a menu set with `setContextMenu` can be shown (no `popUpContextMenu`, no `right-click`). Verified from source.
- **A bug this fixes.** The shipped Linux build used `right-click` and `popUpContextMenu`, neither of which exists on Linux, so its tray icon had no menu at all. Verified from source (typings); the live check is L2.
- **Which desktops.** KDE Plasma, Cinnamon, XFCE with its status notifier plugin and Ubuntu's GNOME (AppIndicator extension on by default) register a host; stock GNOME (Fedora, Debian) does not. Unproven, from common knowledge, not a source read here: checklist L1 and L3.
- **What 075 does.** The app asks the same D-Bus question Chromium asks (`gdbus`, else `dbus-send`) at start and after every close. When a host is registered, closing hides the window to the tray as on macOS. Otherwise, or when neither tool answers, closing minimises the window, so it stays in the window list (D13); its web pages move to the session host and come back when the window is restored. An X11 desktop with only an XEmbed tray gets the minimised window too: safe, but not as nice as hiding. The exact output text of `gdbus` and `dbus-send` was written from their usual formats, not a source read: unproven, checklist L3.
- **Start at login.** Electron's `setLoginItemSettings` is macOS and Windows only (typings). Conduit writes `$XDG_CONFIG_HOME/autostart/conduit.desktop` (`~/.config/autostart`, `conduit-dev.desktop` for the dev build) and removes it to turn the switch off, as the freedesktop autostart spec describes; an entry with `Hidden=true` reads as off. `Exec` points at the AppImage file when run from one (`$APPIMAGE`), else the program, quoted by the desktop entry rules (spaces, quotes, `$`, backticks, backslashes and `%`). Verified from source. The switch is in the tray menu only, so a desktop with no tray has no way to turn it on: noted for the owner.

### Which secret store is used, and what happens with the unprotected fallback?

- **Answer.** Electron's safeStorage docs: `gnome_libsecret` on GNOME, Cinnamon, XFCE, Pantheon, Deepin, UKUI and Unity, `kwallet`/`kwallet5`/`kwallet6` on KDE, `basic_text` when the desktop is not recognised, and with no secret store items "are unprotected as they are encrypted via hardcoded plaintext password". Verified from source. Ticket 104 already treats `basic_text` (and any unknown backend) as no store: nothing secret is saved, and the user signs in and unlocks at each start (D20). Whether libsecret limits which programs of the same user may read Conduit's item was not checked; it is assumed not to.

## Weaknesses found, not fixed in 075

1. **One pipe name for every Windows account.** Named pipes live in one namespace for the whole machine (Microsoft Learn says to use the logon SID "to prevent remote users or users on a different terminal services session from accessing a named pipe"), and libuv creates the first instance with `FILE_FLAG_FIRST_PIPE_INSTANCE`, which fails with `ERROR_ACCESS_DENIED` when the name exists. So when two accounts on one PC both run Conduit, the second one's IPC server does not start and its agents reach the first account's pipe, which refuses them. Verified from source; checklist W10. A per-account name fixes it, but agent configs written by Conduit carry the pipe path (`CONDUIT_SOCKET_PATH`), so a rename needs those configs migrated; left for a follow-up.
2. **Another account could create the pipe first.** A program of another account that creates `\\.\pipe\conduit` before Conduit starts, with an access list open to all, makes Conduit's server fail to start and receives this user's agent requests. Node cannot ask a pipe who serves it, so the fix is an unpredictable pipe name kept in a file only this user can read, or a native check of the server's owner. Unproven in practice; checklist W11. Needs an owner decision.
3. **The WebView2 helper's own pipe** (`\\.\pipe\conduit-wv2-<session id>`) is made by the .NET helper, whose access list was not read for this note.

## Owner checklist: Windows VM (Windows 11, beta build, two local accounts: an administrator "A" and a standard "B")

1. W1. Install the beta as A and sign in. Turn on Allow external agents. Open a trusted vault.
2. W2. Close the window. The tray icon stays. Hover it: the tooltip says "Conduit". Right-click it: the menu shows the vault count, Show Conduit, New chat, Credential Picker, Start at login and Quit Conduit. Left-click it: the window comes back.
3. W3. Close the window. From Claude Code, ask for a web session on a page with a clock or counter, then a screenshot, then another a minute later. The page has moved on in the second one.
4. W4. With that web session open and the window closed, lock the screen (Win+L) for 2 minutes, unlock, and take a screenshot again. Note whether it comes back within 5 seconds or fails.
5. W5. Open a web entry set to the WebView2 engine in a tab, close the window, wait a minute, reopen it. Note whether the page is still live.
6. W6. In the tray menu, tick Start at login. Open Task Manager, Startup apps: "Conduit" is listed and enabled. Sign out and back in: Conduit starts. Untick it: the entry is gone.
7. W7. Close the window and have an agent ask something that needs your OK. A toast "<chat> needs your OK" shows with Once, Deny and Open chat; Once lets the call run.
8. W8. Leave A signed in with Conduit running. Switch user to B (standard). As B, run the agent helper from A's install folder with `CONDUIT_SOCKET_PATH=\\.\pipe\conduit` and call any tool (or run `[System.IO.Pipes.NamedPipeClientStream]::new('.', 'conduit', 'InOut').Connect(2000)` in PowerShell). It fails with access denied. Then try read only (`'In'`): it connects but nothing can be sent.
9. W9. As A, run the same PowerShell line in a normal (not elevated) window from a second administrator account: refused. Elevated: it connects. This is expected.
10. W10. With A's Conduit running, sign in as B and start Conduit. Note whether B's agents work (expected today: they do not, weakness 1).
11. W11. Not to run on a real machine without the owner's go-ahead: as B, create `\\.\pipe\conduit` first with a small PowerShell server, then start Conduit as A. Note that A's MCP stops working (weakness 2).

## Owner checklist: Linux VM (one Ubuntu GNOME, one Fedora GNOME, one KDE Plasma; each on Wayland, and Ubuntu also on X11)

1. L1. On each desktop, run `gdbus call --session --dest org.kde.StatusNotifierWatcher --object-path /StatusNotifierWatcher --method org.freedesktop.DBus.Properties.Get org.kde.StatusNotifierWatcher IsStatusNotifierHostRegistered` and note the output (expected `(<true>,)` on Ubuntu and KDE, an error on Fedora GNOME).
2. L2. Start the beta (AppImage and .deb). Where L1 said true: the tray icon shows; clicking it opens the menu with the same items as macOS, the waiting count is in its tooltip.
3. L3. Close the window. Where L1 said true: the window disappears and the tray menu's Show Conduit brings it back. On Fedora GNOME: the window minimises and stays in the dash; clicking it restores it. If `gdbus` is missing, remove it from PATH for one run and check `dbus-send` gives the same result.
4. L4. Close the window (X11 and Wayland). From Claude Code, open a web session, take a screenshot, wait a minute, take another. Both work and the page moved on.
5. L5. Same as L4 with the window minimised on Fedora GNOME, then restore it: the web tab is shown live in the window.
6. L6. Tick Start at login in the tray menu: `~/.config/autostart/conduit.desktop` exists, its `Exec` points at the AppImage file (not `/tmp/.mount_...`). Log out and in: Conduit starts. Untick: the file is gone.
7. L7. Have an agent ask for your OK with the window closed: a notification shows (no buttons on Linux); clicking it opens the chat.
8. L8. On a desktop with no keyring (for example a window manager session with `--password-store=basic`), the "No system keyring found" note shows once and nothing is saved (ticket 104).
9. L9. Run the live suites on the Linux VM from the integration checkout: `node scripts/verify/run.mjs trust chats external-agents`. All pass (the 075 acceptance criterion).
