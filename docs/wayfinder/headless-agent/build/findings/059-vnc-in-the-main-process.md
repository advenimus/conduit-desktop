# 059 findings: VNC in the main process

Check for ticket [059](../issues/059-spike-vnc-in-the-main-process.md). Gates tickets [069](../issues/069-vnc-connects-and-logs-in-from-the-main-process.md), [070](../issues/070-agent-vnc-tools-work-with-no-view.md) and [071](../issues/071-vnc-view-as-a-frame-viewer.md). Written 2026-12-03 against the integration branch at e4043a9 (Electron 44.4.5, its Node 24.21.0, BoringSSL). Library checked: `rfb2` 1.1.0, the newest on npm.

## Recommendation

Adopt `rfb2` 1.1.0, pinned exactly, in the main process. Build 069 and 070 now. Run the owner's checks at the end of this file before 071 deletes noVNC, because 071 is the step that cannot fall back.

- **Linux: yes.** Against TigerVNC 1.16.2 and x11vnc 0.9.17 in containers, from a real Electron main process with no window at all: login, frames, typing, clicks, wheel, clipboard both ways (TigerVNC), resize and screenshots all worked.
- **macOS Screen Sharing: very likely, not proven.** On this Mac's own Screen Sharing, `rfb2` in Electron read Apple's `RFB 003.889` banner, picked Apple Remote Desktop login (type 30) when a username is given and VNC password (type 2) when not, and read the server's login parameters. It stopped there and sent nothing. The ARD login math (Diffie-Hellman, MD5, AES-128-ECB) runs in Electron and a fake Apple server decrypted the login correctly. A real login needs the owner.
- **Windows: not tested.** No Windows server was reachable under the rules. Needs the owner.
- **Stable enough: yes, with four rules for 069.** No `rfb2` bug was found in its protocol work. What bit was Electron, not the library: anonymous TLS does not work in Electron. 069 must (1) pass its own `security` list without the anonymous TLS types, (2) run an update pump that always asks for the next incremental update, (3) treat any `close` it did not start as the session ending, and (4) give the socket a keepalive or a watchdog.

## How this was checked

- **Servers.** One Alpine container in OrbStack (never Docker Desktop), ports bound to `127.0.0.1` only, test-only passwords:
  - TigerVNC 1.16.2 `Xvnc` offering every type it has: X509Plain, X509Vnc, X509None, TLSPlain, TLSVnc, TLSNone, Plain, RA2_256, RA2, RA2ne_256, RA2ne, VncAuth (test CA and certificate made in the container, Unix user for Plain through PAM).
  - TigerVNC with its own defaults (TLSVnc, VncAuth), the most common real Linux setup.
  - TigerVNC with no security (None), later replaced by a 1920x1080 desktop for timing.
  - x11vnc 0.9.17 on Xvfb with a VNC password.
  - Each desktop ran an `xterm` writing every keystroke to a file, `xinput test-xi2 --root` logging every button, and `xclip` for the clipboard. So input was checked on the server side, not by looking at pictures.
- **Client.** `rfb2` installed only in a scratch folder outside the repo. The same throwaway scripts ran in three runtimes: plain Node 22.23 (OpenSSL 3.5.7), Electron 44.4.5 as Node (`ELECTRON_RUN_AS_NODE=1`), and a real Electron main process (`app.whenReady`, Dock hidden, `BrowserWindow.getAllWindows().length` was 0 before and after). Screenshots used `sharp` from the repo's own `node_modules`, as `electron/services/rdp/framebuffer.ts` does.
- **macOS.** This Mac's Screen Sharing was already on (spike 23 found it on). Handshake only: the credentials callback refused, so no username or password left the script. No setting was changed and nothing outside this Mac was contacted.
- **Source.** Read `rfb2` 1.1.0 `src/` (client, security handlers, framebuffer), its changelog, its commit and issue list, and its test-server setup. Read today's code: `src/components/sessions/VncView.tsx`, `electron/services/vnc/session.ts`, `electron/ipc/vnc.ts`, `patches/@novnc+novnc+1.6.0.patch` and noVNC 1.6.0 `lib/rfb.js`.
- **Clean-up.** The container and the image built for it were removed; no dangling image was left. The base `alpine:latest` image was already on this Mac and stays. OrbStack's build cache may still hold the Alpine package layers (a few hundred MB); it was not pruned because pruning is machine-wide. Scratch scripts and raw results stay in the session scratch folder `vnc-spike/` (`scripts/`, `out-*.jsonl`, `out/*.png`).
- **Tags.** Verified (container run): run against the container servers. Verified (code read): read in source. Verified (fake server): run against an in-process server written for the spike. Needs the owner's real server: macOS login or Windows. Assumed: neither.

## Q1. Does login work against macOS Screen Sharing, Windows and Linux VNC servers?

**Answer.** Linux: yes for every type the library lists, except the three anonymous TLS types inside Electron. macOS: everything up to sending the login works; the login itself needs the owner. Windows: needs the owner.

**Linux evidence.** Results are the same in plain Node, Electron as Node and the Electron main process unless the last column says otherwise.

| Server and type | Result | Tag |
|---|---|---|
| TigerVNC None | logs in | Verified (container run) |
| TigerVNC VncAuth (2) | logs in | Verified (container run) |
| TigerVNC VeNCrypt Plain (256), Unix user | logs in | Verified (container run) |
| TigerVNC X509None, X509Vnc, X509Plain, with the test CA passed as `tls.ca` | logs in | Verified (container run) |
| TigerVNC X509Vnc without the CA | `TLS_FAILED` "unable to verify the first certificate". No fallback to another type | Verified (container run) |
| TigerVNC TLSNone, TLSVnc, TLSPlain (anonymous TLS) | Node: logs in. **Electron: fails**, `PROTOCOL_ERROR` "SSL routines:OPENSSL_internal:INVALID_COMMAND". `rfb2` asks for the `aNULL` cipher list, which BoringSSL does not have | Verified (container run) |
| TigerVNC RA2_256, RA2, RA2ne_256, RA2ne | logs in | Verified (container run) |
| TigerVNC defaults (TLSVnc, VncAuth), no `security` option | logs in, but `rfb2` picks VncAuth inside VeNCrypt, not TLSVnc: its default order puts plain VNC before the TLS types. With TLSVnc put first, Electron fails as above | Verified (container run, server log) |
| x11vnc VncAuth | logs in | Verified (container run) |
| Wrong password | `AUTH_FAILED` with the server's reason | Verified (container run) |
| No password given | `AUTH_REQUIRED` before anything is sent | Verified (container run) |
| Nothing listening | `CONNECTION_FAILED` | Verified (container run) |

Two server quirks seen on the way, not `rfb2` problems:

- TigerVNC blocks an address for 10 seconds after 5 failed logins and then answers `SERVER_REFUSED` "Too many security failures". 069 should show that as its own message, not as "wrong password". Verified (container run).
- TigerVNC keeps only the first 8 characters of a VNC password. VncAuth ignores the rest, but RSA-AES compares the whole text, so a longer password fails RSA-AES unless only its first 8 characters are sent. Verified (container run, 11-character password failed, its first 8 passed).

**macOS evidence (this Mac, handshake only).**

| Check | Result | Tag |
|---|---|---|
| Banner | `RFB 003.889`, answered as 3.8 | Verified (handshake only) |
| With a username | `rfb2` picks ARD (30), reads the key length, prime and server key, then asks for username and password | Verified (handshake only) |
| Without a username | picks VNC (2), reads the challenge, then asks for the password | Verified (handshake only) |
| ARD login math in Electron | a fake Apple server (banner 003.889, types 30, 33, 36, 31, 32, 2, 35, a 1024-bit prime) decrypted the right username and password, including a non-ASCII password | Verified (fake server) |
| Real login, picture and input | not tried: needs a Mac user account's password | Needs the owner's real server |

Apple also offers types 31 to 36. `rfb2` does not do them and does not need them: noVNC also uses only 30 or 2 today. Verified (code read).

**Windows.** Needs the owner's real server. What the code says: TightVNC for Windows offers Tight (16) and VNC (2), both in `rfb2`. UltraVNC offers VNC (2) and MS Logon II (113), both in `rfb2`; its encryption plugins (for example SecureVNC) are not. RealVNC's RSA-AES types share numbers with TigerVNC's and the README says it talks to RealVNC, but that is the vendor's claim. Verified (code read) for what `rfb2` has; assumed for what each Windows server offers.

**Compared with today.** The noVNC 1.6.0 in the app supports None, VNC, RA2ne, Tight, VeNCrypt (Plain only, no TLS, since it runs in a browser), XVP, ARD, MS Logon II and Plain. Conduit patches it to skip ARD when there is no username, so password-only Macs fall back to VNC password. `rfb2` covers all of those types and does the same fallback by default (`defaultSecurity`). Verified (code read).

## Q2. Do frames arrive and does input work?

**Answer.** Yes on Linux, from a main process with no window. Needs the owner for macOS and Windows.

| Check | TigerVNC | x11vnc | Tag |
|---|---|---|---|
| First pixels after login | 24 to 31 ms | about 1.5 s (x11vnc polls the screen) | Verified (container run) |
| Corner pixel is the desktop colour `336699` | yes | yes | Verified (container run) |
| Typing `Hello, World! 123 ~\|@#` with `keysymFromChar`, then Return | arrived exactly in the remote `xterm` | same | Verified (container run) |
| Left click, wheel up, right click with `pointerEvent` | server saw buttons 1, 4, 3 at the right place | same | Verified (container run) |
| Typing the way today's view does (Shift_L around shifted characters, code point keysyms, `\n` as keysym 10, `€`) | `Today A~é€`, newlines kept | not run | Verified (container run) |
| Screen changes after input reach the framebuffer | within 15 to 20 ms | within about 5 s | Verified (container run) |
| Clipboard client to server, UTF-8 `☃` | yes (Extended Clipboard) | Latin-1 text reached x11vnc (its log counts it); reading it back in the container worked in one of three tries | Verified (container run) |
| Clipboard server to client, `é` | yes | none arrived | Verified (container run) |
| Resize with `setDesktopSize` | 1280x720 accepted, framebuffer followed | refused: "resizing is prohibited" | Verified (container run) |
| Server killed mid-session | `close` with `hadError` false within 70 ms, no `error` event; waits then reject with `CONNECTION_CLOSED` | not run | Verified (container run) |

The x11vnc clipboard misses look like the container's x11vnc setup: `rfb2` sent the right message both times. They are not proven to be `rfb2`. Check on a real Linux desktop.

**Timing at 1920x1080 in Electron, whole screen changing.** About 63 updates a second, 70 megapixels a second, at 17 percent (Tight), 27 percent (ZRLE) or 31 percent (Raw) of one core, decoded on the main thread. A PNG screenshot from the framebuffer with `sharp` took 8 to 24 ms, JPEG 11 to 17 ms. This is loopback; a real network gives fewer pixels and less work. Verified (container run).

**Two protocol facts 069 must design for.**

- TigerVNC answers the first full ("non-incremental") request with only a screen-size message and sends pixels after the next incremental request. A loop that asks for full updates again and again never gets a picture; that is how the spike first saw a black screen. An update pump that sends an incremental request after every update (or `rfb2`'s `updates()` iterator) works on both servers. Verified (container run).
- `client.supports` is empty right after `connect()`; the server confirms features in the first update. Read it after the first update. Verified (container run).

**Behaviour changes users and agents will notice.**

- Agent screenshots now show the remote mouse pointer, because the server draws it into the picture: `rfb2`'s default encodings do not ask for a separate cursor. noVNC asks for one and draws it on its own canvas, so today's screenshots have no pointer. Verified (container run for the pointer in the picture; code read for noVNC).
- Agent screenshots become lossless. noVNC asks for JPEG at quality 6, so today's screenshots can have JPEG blur. Verified (code read).

## Q3. Is the library, rewritten in October 2026, stable enough to adopt?

**Answer.** Yes, pinned to exactly 1.1.0, behind the session class 069 adds.

- **What it is.** A full TypeScript rewrite by the original author: 1.0.0 on 2026-10-14, 1.1.0 on 2026-10-15. MIT, no runtime dependencies, about 690 KB unpacked, ES module (the main process is ES modules too: `"type": "module"`, `module: Node16`), npm provenance attestation. Needs Node 22.12 or later; Electron 44 has 24.21. Verified (code read, npm registry).
- **Since then.** No commits after 1.1.0 and no new bug reports by 2026-12-03 (one open dependency bump). That is quiet, which also means little outside use. Verified (GitHub API).
- **1.1.0 fixes a security advisory** (GHSA-r442-xqw3-694f: unbounded decompression of clipboard and zlib data). Never take 1.0.0. Verified (changelog).
- **Tests the author ships.** Unit tests for every decoder and security type, and integration tests against TigerVNC 1.15, x11vnc, TightVNC, TurboVNC and QEMU in Docker. This spike ran against a newer TigerVNC (1.16.2), built its own servers, and got the same results, except the Electron-only TLS failure their CI cannot see (it runs plain Node). Verified (code read, container run).
- **Weak spots found, none in the protocol code.**
  - Anonymous TLS cannot work in Electron (BoringSSL has no `aNULL` ciphers), and the error comes out as `PROTOCOL_ERROR` instead of `TLS_FAILED` because `tls.connect` throws before `rfb2`'s handler. Verified (container run, code read).
  - The default order prefers plain VNC over TLSVnc and lists clear-text Plain before RSA-AES. A policy choice, not a bug; pass our own list. Verified (code read, container run).
  - After a failed type there is no fallback to the next one, so the list must be right before connecting. Verified (container run).
  - No TCP keepalive and no idle timeout, so a network that drops without closing leaves the session looking connected. Verified (code read); the effect is assumed, not run.
  - Unknown server message types end the connection on purpose (`UNSUPPORTED_MESSAGE`). Any Apple or Windows server quirk will show up as that error, which is easy to see in the owner's check. Verified (code read).

## What tickets 069 to 071 must do

**069, VNC connects and logs in from the main process.**

- Add `rfb2` at exactly `1.1.0` to `dependencies`. Import it only in `electron/`.
- A main-process session class owns one `RfbClient` and one `Framebuffer` (`Framebuffer.attach(client)`). Model it on `RdpSession` and `electron/services/rdp/framebuffer.ts`; keep `VncSessionManager`'s `SessionEnds` reporting.
- Always pass `security`. Never include TLSNone, TLSVnc or TLSPlain (they break in Electron). Leave out VeNCrypt Plain (256), which sends the password in clear, unless the owner wants parity with today's noVNC; if kept, put it last. Include the X509 types only when the entry has a certificate the user trusts (the RDP certificate trust flow is the model), because without a CA they fail with no fallback. The list the spike used and recommends:
  - with a username: None, ARD, RA2_256, RA2, RA2ne_256, RA2ne, MS Logon II, VNC, Tight;
  - without: None, RA2_256, RA2, RA2ne_256, RA2ne, VNC, Tight.
- Pass `timeout` (the spike used 15 s); there is none by default.
- Open the socket yourself and pass it as `stream`, with `setKeepAlive(true, ...)`, or add an idle watchdog. Assumed to work: the README says any duplex stream; not run in the spike.
- Run an update pump: after every `update`, request the next incremental update (with back-pressure, one request in flight). "Has a picture" means the first update with `pixels` or `copy` rects, not the first update.
- Read `client.supports` after the first update.
- Any `close` that Conduit did not start means the session ended: report it through the existing `onEnded`. After connect, errors arrive as `error` then `close`; a server that just goes away gives only `close(false)`.
- Map errors to plain messages: `AUTH_FAILED`, `AUTH_REQUIRED` (with `needs`, which replaces today's "This VNC server requires a username" text), `SERVER_REFUSED` (including "Too many security failures"), `TLS_FAILED`, `UNSUPPORTED_SECURITY`, `CONNECTION_FAILED`, `TIMEOUT`.
- Unit tests: `rfb2`'s `createServer` gives an in-process server with None or VNC password, enough for most tests. ARD and VeNCrypt need a small hand-written fake server; the spike's ARD fake is about 60 lines (`vnc-spike/scripts/ard-fake-server.mjs`). Vitest runs in plain Node with OpenSSL, so it cannot see the BoringSSL failure: test the `security` list itself.

**070, agent VNC tools work with no view.**

- Screenshot: `Framebuffer.toRgba()` then `sharp`, as RDP does. Expect 8 to 24 ms at 1080p. The picture now includes the pointer and is lossless.
- Click: `pointerEvent(x, y, mask)` then `pointerEvent(x, y, 0)`; masks are `buttons.left` 1, `middle` 2, `right` 4. Wheel: press and release `wheelUp` 8 or `wheelDown` 16. Drag: down, moves with the mask held, up. Coordinates are framebuffer pixels, so today's `getBoundingClientRect` scaling goes away.
- Type and keys: keep the pure `src/lib/vnc-keysyms.ts` rules (move them where the main process can import them) or use `keysymFromChar`; both gave the right text on TigerVNC. The bytes on the wire are the same as noVNC's today, so key behaviour does not change.
- Clipboard: `updateClipboard`; it sends UTF-8 only when `supports.unicodeClipboard`.
- Dimensions: `client.width` and `client.height`.
- Delete the renderer relay: `sendMcpRequest`, `vnc:mcp_request`, `vnc_mcp_response` and the 10 second timeout.

**071, VNC view as a frame viewer.**

- Send dirty rectangles to the tab the way `rdp:frame` does, using `toRgba(colorMap, area)` per rectangle. Decoding stays in the main process; the cost above is well within budget.
- Keep scaling the picture to the pane (today `scaleViewport` is on and `resizeSession` is off). Do not depend on resizing the remote desktop: x11vnc refuses it.
- Move the focus-time clipboard sync and the `clipboard` event to IPC. `bell` is available if wanted.
- Remove `@novnc/novnc`, `patches/@novnc+novnc+1.6.0.patch` and `electron/services/vnc/ws-bridge.ts`; the renderer never receives the password. Update `CLAUDE.md` and `docs/FEATURES.md`, which say `rfb2` (true only after this).

## The owner's check list

About 15 minutes. Run it before 071 merges. Use a test account where you can; the password is read from an environment variable and never printed.

1. Make a scratch folder outside the repo and install the library there: `mkdir ~/vnc-check && cd ~/vnc-check && npm init -y && npm install rfb2@1.1.0`.
2. Save the script below as `~/vnc-check/check.mjs`.
3. Run each line twice: once with `node`, once inside Electron with `ELECTRON_RUN_AS_NODE=1 <repo>/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron` in place of `node`. Electron is the one that matters.
4. **macOS Screen Sharing.** Open TextEdit on the Mac you connect to and click into a document.
   - User login: `VNC_PASSWORD='…' node check.mjs <mac-host> 5900 <mac-user> --type 'Conduit check A~é' --wait-clipboard`. Expect `"securityType":"ARD (30)"`, a picture in `vnc-check-1.png`, the text in TextEdit, and `conduit vnc check é` when you paste on the Mac. Copy something on the Mac within 20 seconds and expect a `clipboard from server` line.
   - Password only (only if "VNC viewers may control screen with password" is on): the same without the user name. Expect `"VNC (2)"`.
   - Wrong password once: expect `AUTH_FAILED`, not a hang.
5. **Windows VNC server** (TightVNC, UltraVNC or RealVNC, whichever you use). Open Notepad. `VNC_PASSWORD='…' node check.mjs <win-host> 5900 --type 'Conduit check A~é' --click 200,200`. Add a user name for UltraVNC MS Logon or RealVNC system login. Expect a login line, a picture, the text in Notepad and the clipboard text when you paste.
6. **Linux desktop** (optional; the containers covered TigerVNC and x11vnc): the same command against a real desktop, mainly to see the clipboard both ways.
7. Send back the printed lines and the two PNGs for each server. Any `UNSUPPORTED_SECURITY`, `UNSUPPORTED_MESSAGE` or `PROTOCOL_ERROR` line is the important part.

```js
// VNC check for one real server. Password comes from VNC_PASSWORD, never from the command line.
// node check.mjs <host> [port] [username] [--type "text"] [--click x,y] [--wait-clipboard]
import { writeFileSync } from 'node:fs'
import zlib from 'node:zlib'
import { connect, Framebuffer, keysyms, keysymFromChar, buttons, securityName, security as S } from 'rfb2'

const args = process.argv.slice(2)
const flag = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1] }
const typeText = flag('--type')
const click = flag('--click')
const waitClip = args.includes('--wait-clipboard') && args.splice(args.indexOf('--wait-clipboard'), 1)
const [host, port = '5900', username] = args
const password = process.env.VNC_PASSWORD
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (o) => console.log(JSON.stringify(o))

// The order ticket 069 is told to use: no anonymous TLS (it fails in Electron), no clear-text Plain.
const security = username
  ? [S.None, S.ARD, S.RA2_256, S.RA2, S.RA2ne_256, S.RA2ne, S.MSLogonII, S.VNC, S.Tight]
  : [S.None, S.RA2_256, S.RA2, S.RA2ne_256, S.RA2ne, S.VNC, S.Tight]

function png(rgba, w, h) {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]) }
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4)
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const runtime = process.versions.electron ? `electron ${process.versions.electron}` : `node ${process.versions.node}`
const t0 = performance.now()
let client
try {
  client = await connect({ host, port: Number(port), username, password, security, timeout: 15000 })
} catch (e) {
  log({ step: 'login', ok: false, runtime, code: e.code, message: e.message })
  process.exit(1)
}
log({ step: 'login', ok: true, runtime, ms: Math.round(performance.now() - t0), securityType: securityName(client.securityType), serverVersion: client.serverVersion.trim(), size: `${client.width}x${client.height}`, name: client.name })

const fb = Framebuffer.attach(client)
const seen = {}
let pixelUpdates = 0
client.on('rect', (r) => { seen[r.encoding] = (seen[r.encoding] ?? 0) + 1 })
client.on('update', (u) => {
  if (u.rects.some((r) => r.type === 'pixels' || r.type === 'copy')) pixelUpdates++
  setTimeout(() => client.connected && client.requestUpdate(true), 30)
})
client.on('clipboard', (text) => log({ step: 'clipboard from server', text }))
client.on('error', (e) => log({ step: 'error', code: e.code, message: e.message }))
client.on('close', (hadError) => log({ step: 'closed', hadError }))

const tf = performance.now()
while (pixelUpdates === 0 && performance.now() - tf < 15000) await sleep(50)
writeFileSync('vnc-check-1.png', png(fb.toRgba(), fb.width, fb.height))
log({ step: 'first frame', ok: pixelUpdates > 0, ms: Math.round(performance.now() - tf), saved: 'vnc-check-1.png', supports: Object.keys(client.supports).filter((k) => client.supports[k]) })

if (click) {
  const [x, y] = click.split(',').map(Number)
  client.pointerEvent(x, y, 0); client.pointerEvent(x, y, buttons.left); client.pointerEvent(x, y, 0)
  log({ step: 'clicked', x, y })
}
if (typeText) {
  await sleep(300)
  for (const ch of typeText) {
    const k = ch === '\n' ? keysyms.Return : keysymFromChar(ch)
    client.keyEvent(k, true); client.keyEvent(k, false)
  }
  log({ step: 'typed', chars: [...typeText].length })
}
client.updateClipboard('conduit vnc check é')
log({ step: 'clipboard to server', text: 'conduit vnc check é', unicode: client.supports.unicodeClipboard })
await sleep(waitClip ? 20000 : 2000)
writeFileSync('vnc-check-2.png', png(fb.toRgba(), fb.width, fb.height))
log({ step: 'second frame', saved: 'vnc-check-2.png', encodingsSeen: seen })
await client.close()
```

The script was dry-run in Node and in Electron against an in-process `rfb2` server: login, first frame, click, typing and clipboard reached the server, and a wrong password gave `AUTH_FAILED`.
