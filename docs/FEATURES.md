# Conduit Features

[Conduit 1.0 release notes](releases/v1.0.0.md) · [Getting started](https://www.conduitdesktop.com/docs/getting-started) · [Security model](../SECURITY.md)

For the new desktop workflows, see [native chats](#native-chats), [memory](#memory), [scheduled chats](#scheduled-chats), [phone pairing](#phones-as-remotes-pairing), [trusted vaults](#trusted-vaults) and [MCP](#mcp-server).

---

## Connection Types

### SSH (Terminal Sessions)
- Username/password and SSH key authentication
- **Server identity check (known hosts)**: the first connection to a server shows its host key fingerprint (OpenSSH's `SHA256:` form) and asks Trust once, Always trust or Cancel; Always trust keeps it on this device (`known-hosts.json` in the data folder, per protocol, host and port, not synced). A host key that differs from the trusted one shows a warning with both fingerprints and connects only if you choose Trust the new one. A connection an agent opens never trusts a server by itself: a server not trusted yet is a question to you in the usual agent question (dialog, chat, tray, phone), and Allow trusts it on this device; a changed host key is refused with a message telling the agent to ask you. No answer in a minute counts as Cancel, and the handshake time limit leaves out the time you take to answer
- **Key exchange without pauses**: servers with no curve key exchange use the fixed Diffie-Hellman groups (2048 to 8192 bits) without pausing the app, on connect and on every rekey. The strongest group the server shares is used first (4096 bits ahead of 8192, then 6144 and 3072), then group exchange, then the 2048-bit group; a group the server picks must be a safe prime of 2048 to 8192 bits, checked in the background with 64 primality rounds (up to a few seconds for 8192 bits) before it is used
- **Keyboard-interactive fallback**: Automatically answers keyboard-interactive prompts with the configured password, so servers that advertise only keyboard-interactive (e.g. VMware ESXi) connect successfully
- **SSH auth method selection**: When a credential has both an SSH key and a password, choose which method to use per-credential or per-entry (default: SSH key)
- **Global SSH auth default**: Configurable in Settings → Sessions → SSH — sets the default auth method when both key and password are present
- **Terminal font family**: Settings → Sessions → Terminal takes any installed font (type a name or browse the installed fonts), with a live preview including Nerd Font icons. The built-in fonts (Menlo, Monaco, Consolas, Courier New) stay as the fallback. Applies to SSH, local, agent and command terminals, and open terminals switch as soon as the setting is saved. Nerd Font icons are scaled to fit their cell
- Auto-detection of local SSH keys (~/.ssh/id_rsa, id_ed25519)
- Real-time terminal via xterm.js + node-pty
- Terminal buffer reading with configurable history
- Dynamic terminal resize (cols/rows)
- Multi-session support with tabbed interface

### RDP (Remote Desktop)
- FreeRDP 3.x native engine via C helper binary (conduit-freerdp)
- Resolution presets: match window, 1920x1080, 1280x720, 1440x900, custom
- Color depth: 32/24/16/15-bit
- Sound routing: local, remote, or disabled
- Quality presets: best, good, low (controls visual fidelity vs. performance)
- Bidirectional clipboard sync (text) via CLIPRDR channel, per-entry toggle
- Bidirectional file clipboard transfer via MS-RDPECLIP file stream protocol
  - Local → Remote: copy files on local machine, Ctrl+V (or right-click paste) in remote Windows desktop
  - Remote → Local: copy files in remote Explorer, download notification with file list appears in session
  - Real-time progress bars for both upload and download transfers with file size display
  - Multi-file and directory support (nested directory structures preserved)
  - Large file support (>4GB via 64-bit offsets, chunked 256KB transfers)
  - Theme-aware progress UI across all color schemes
  - Dismiss notification with proper backend state cleanup
- DNS resolution fallback: dual-strategy hostname resolver (OS `dns.lookup` → c-ares `dns.resolve4`) for corporate Windows environments where standard resolution fails
- Network Level Authentication (NLA) support
- **Certificate check**: a computer or RD Gateway certificate FreeRDP cannot verify is sent to the app, which decides with the same known hosts and the same rules as SSH (a question for a new one, a warning for a changed one, agents never trust by themselves). FreeRDP's own certificate store is never written. Every connection runs over TLS, with NLA on or off: legacy RDP security (which has no certificate) is never offered, so a server that allows only it cannot connect, and the error says the server may allow only legacy RDP security and to set its security layer to TLS (SSL) or Negotiate
- Actionable connection error messages: failures surface a specific cause and suggested fix (e.g. credentials, NLA, host reachability) instead of a generic error
- Shared folder redirection with per-drive read-only enforcement
- Dynamic display resizing via RDPEDISP channel
- High DPI / Retina display support (per-connection toggle, physical pixel resolution + DPI scale factors)
- **Display Scale slider**: Global setting (Settings → Sessions → RDP) to manually adjust the effective resolution from 50% to 200% in 5% steps — higher scale = bigger objects, lower = smaller. Active RDP sessions automatically reconnect on change for instant feedback.
- Mouse: click, double-click, drag, scroll, hover tracking
- Keyboard: full key press/release, text input
- Screenshot capture (PNG/JPEG, quality control, regional capture)
- **Not tied to a window**: a session opened while no window exists keeps its screen, so agents can still take screenshots. A window opened later, or a new window that replaces the old one, gets the current screen and then live updates
- Bitmap caching, server pointer rendering
- Hostname override for multi-homed servers
- Send Ctrl+Alt+Delete via RDP tab context menu
- **RD Gateway** (see `docs/RDP_GATEWAY.md`): connect through a Remote Desktop Gateway over HTTPS
  - A gateway is its own vault object (New Entry > RD Gateway): server, port, skip for local addresses, transport under Advanced
  - Gateway login: type one in (password stored encrypted), link a saved credential, or use the login of the RDP entry that connects through it
  - RDP entry Gateway tab: No gateway or one of the vault's gateways, plus New gateway... to make one on the spot. A deleted gateway shows a warning
  - The gateway editor says how many RDP entries use it, and deleting one in use says how many entries it affects
  - Gateways show in the sidebar with their own icon and are left out of every login picker
  - The connecting screen names the gateway, and gateway failures (login, unreachable, refused by policy, certificate) get their own error messages
  - iOS shows a gateway as a regular credential and connects RDP entries straight to the computer

### VNC (Virtual Network Computing)
- Password authentication via rfb2 client
- **Logs in from the main process**: each VNC session's connection lives in the main process, so it logs in, keeps a current picture of the remote screen and notices the server going away with no window open. Logins it accepts, in order: none, then (with a username) Apple Remote Desktop, RSA-AES (256 and 128, full and handshake-only encryption), MS Logon II (with a username), a VNC password, Tight; an entry with no username tries Apple Remote Desktop and MS Logon II last, so a Mac with VNC passwords off says it needs a username and password. Anonymous TLS and clear-text Plain logins are never used. Apple Remote Desktop logs in without pausing the app: a standard key group is used at once, and any other prime is tested in the background first. A key group under 1024 bits is refused as too weak to use safely, since someone listening could read the password. A failed login says why when the session opens: a wrong password (or username and password, when the login type sent one), a missing password or username, no login method in common, a server blocking logins after too many tries, a server that cannot be reached or does not answer within 15 seconds. A server that claims a screen over about 67 million pixels, or sends far more of the screen than was asked for, is disconnected with the reason instead of slowing the app.
- **Agent tools with no window**: the VNC tools (`vnc_screenshot`, `vnc_type`, `vnc_send_key`, `vnc_click`, `vnc_mouse_move`, `vnc_mouse_scroll`, `vnc_mouse_drag`, `vnc_get_dimensions`) act on the session's main-process connection, so they work with the window closed, the tab not open or no window at all, and answer at once. Screenshots are lossless PNG (or JPEG when asked), honour `max_width`, show the remote mouse pointer, and wait up to 5 seconds for a session's first picture. Coordinates are clamped to the screen. `vnc_send_key` holds a key between a `down` and an `up` call, and refuses a key name it does not know; `vnc_mouse_scroll` with `vertical: false` scrolls sideways. Autotype into a VNC session goes the same way
- **The VNC tab is a viewer of that one connection** (rfb2 in the main process; noVNC and its WebSocket bridge are gone): the tab draws the frames the main process sends, only the parts of the screen that changed, scaled to fit the pane (the remote screen is never resized). Your keys, mouse buttons, pointer and wheel go back on the same connection, with the same key mapping as before (left and right modifiers, keypad keys, Command as Alt and Option as Mode_switch on macOS). The clipboard goes both ways: this computer's text is sent when the tab gains focus or you paste, and text copied on the remote desktop lands on this computer's clipboard with a "Copied from remote clipboard" notice. Opening a VNC entry sends only its ids; the main process reads the login from the vault, and nothing sent back to the window holds the password. The remote pointer is drawn into the picture by the server
- Bidirectional clipboard sync (text) via cutText/clientCutText
- Mouse: click, double-click, drag, scroll, movement
- Keyboard: key press/release, text input
- Screenshot capture (PNG/JPEG, quality control)
- Session dimensions query
- Full frame request/refresh

### Web Sessions (WebContentsView / WebView2)
- Native Chromium webview (not iframe)
- **Edge/WebView2 engine** (Windows only): Uses Microsoft Edge WebView2 for native Windows SSO/WAM integration
  - Enables M365 SSO on domain-joined machines (ServiceNow, SharePoint, Outlook Web, etc.)
  - C# helper binary (`conduit-webview2.exe`) hosts WebView2 as Win32 child window parented to Electron HWND
  - Named pipe JSON protocol for bidirectional communication; the helper's pipe is open to the current user only
  - Full WAM/PRT injection (automatic single sign-on via Windows Web Account Manager)
  - Graceful fallback to Chromium when WebView2 Runtime is unavailable
- **Per-entry engine selection**: Auto / Chromium / Edge-WebView2 in entry security settings (Windows only)
- **Global default engine**: Configurable in Settings → General (Windows only)
- Engine resolution chain: per-entry override → global default → auto (prefers WebView2 on Windows)
- Certificate error bypass per-session
- Screenshot capture and content extraction
- Content reading by CSS selector (text/HTML/markdown)
- Multi-step login support with URL pattern matching
- Session positioning and resizing
- Full AI interaction: coordinate-based click, type, scroll, drag, mouse move, send key (matching RDP/VNC interaction model)
- DOM-aware tools: click element by CSS selector, fill input with React/Vue/Angular event dispatch, discover interactive elements, execute arbitrary JavaScript
- Coordinate auto-scaling from screenshot image space to viewport CSS pixels
- Get viewport dimensions query
- **Web sessions keep running with no window**: every web page that is not on screen (a tab in the background, a session no tab shows, or every session while the window is closed to the tray) waits in a hidden session host window. Pages keep running at full speed there and agents can read, type into and screenshot them; reopening the window shows the same pages live. Every web screenshot gives up after 5 seconds instead of hanging, and a page that has not drawn yet is drawn once and captured again. The same on Windows and Linux. On Windows a web page an agent opens with no window always uses the built-in Chromium engine, since the WebView2 engine draws inside the main window
- **The computer stays awake while an agent works**: while any chat here has a reply running (a scheduled run's included, and a question it waits on, so a paired phone can still answer it), Conduit keeps the computer from going to sleep on its own; the display may still sleep. As soon as the last reply ends it lets go. Open sessions, idle chats and a paired phone alone never keep the computer awake
- **Web pages stay on the web**: in either engine, the sessions, tabs and navigation Conduit opens (for the user or an agent) go only to `http` and `https` addresses. In the built-in Chromium engine, the page itself is held to the same: a page or frame cannot navigate to a local file, a `conduit://` link or a link into another app. Its pages get only full screen and plain-text clipboard writes; reading the clipboard, the camera, microphone, location, notifications, devices and opening other apps are refused. Accepting a certificate warning trusts that one certificate on that one host for the tab, so a different bad certificate on any host warns again. The Chromium engine runs every web session on macOS and Linux. On Windows the engine is Auto by default, which picks WebView2 when its runtime is installed; a session uses the Chromium engine there when it or the global default is set to Chromium, when the WebView2 runtime is missing, and for a page an agent opens with no window. These page limits are the Chromium engine's, and so is the next one: no page runs XSLT, an old way to style XML, because it has a security hole the engine has no fix for yet; an XML page that relied on it shows as plain XML. WebView2 pages run on Microsoft Edge's own engine, which Windows updates
- **Multi-tab browsing**: Up to 12 tabs per web session with browser-like tab management
  - Sub-tab bar with tab switching, close buttons, favicons, and loading indicators
  - Drag-to-reorder tabs within a session
  - New tab button creates tab from session's original URL
  - Tab state tracking: URL, title, favicon, loading state, navigation history, HTTPS status
- **Browser navigation toolbar**: Full address bar with back/forward/stop/refresh/home controls
  - Click address bar to edit URL, press Enter to navigate (auto-prepends `https://`)
  - URL display without protocol prefix, HTTPS lock/unlock security indicator
  - Home button returns to original session URL
- **Autofill with selector picker**: CSS selector-based autofill for login forms
  - 3-step guided wizard: click username field → password field → submit button to capture selectors
  - Review step shows picked selectors before saving
  - Skip/Done buttons for partial configuration
  - Autofill bar with fill/pick controls and status indicator (idle/filling/success/error)
  - Persists selectors to credential entry for future one-click autofill
  - The login is filled into the tab whose page loaded. Filling on page load, with no click, happens only on the site saved in the asset (same host and port, as for secret typing), so a popup or redirect to another site gets nothing. When the entry has a login URL pattern, filling on page load also needs the page to match it. A pattern longer than 256 characters, or one that is not a valid expression, can't be saved (the Autofill tab says why) and is not used when one comes in from shared data. Patterns run outside the app's main process with a 200 ms limit per page, so a pattern that would run for hours can't freeze Conduit: it counts as no match and is not run again until Conduit restarts. The Autofill button fills a tab the user drives on any page. Agent tabs fill a login only on the saved site, even from the button: a tab an agent opened, sent input or script to, or a popup from such a tab
- **Download management**: Browser-like download prompt for both Chromium and WebView2 engines
  - Toast notification with file name and size when a download is triggered
  - **Open**: Downloads to temp directory, then opens documents, pictures, media and zip files with the OS default application; anything else (apps, scripts, shortcuts, installers) is shown in Finder or Explorer instead of run
  - **Save As**: Shows native save dialog, downloads to chosen location
  - **Cancel**: Cancels the download and cleans up temp files
  - Real-time progress bar with percentage, bytes transferred, and download speed
  - Works on both Chromium (all platforms) and Edge/WebView2 (Windows) engines
  - Multiple simultaneous downloads supported with independent progress tracking

### Command (Local Execution)
- Run any local command or script as a Conduit entry
- Command, arguments, working directory, and shell (bash, zsh, sh, PowerShell, cmd) configuration
- Run As mode: credential user (cross-user execution via stored credential) or current user
- GUI application toggle with platform-specific guidance (Fast User Switching on macOS, automatic on Windows)
- Configurable timeout (0 = no timeout)
- Read-only terminal output via xterm.js with status overlay (running / exited / error / timeout) and exit code display
- Restart and stop controls in session toolbar
- Windows: native `CreateProcessWithLogonW` (koffi) for cross-user process creation (no PowerShell shim)

### Documents (Markdown)
- Create and edit markdown documents directly in Conduit
- Full-featured markdown editor with formatting toolbar (bold, italic, headings, code, tables, lists, blockquotes, links, images, secrets)
- Split-pane editing: live preview alongside editor
- View mode: full-width rendered markdown
- Unsaved changes indicator with discard confirmation
- Word count display
- Content stored in vault alongside connections and credentials
- An image given by web address (standard markdown syntax) shows as a link that opens in the browser; the app's pages load no remote images, in documents, notes and agent replies alike
- Available on all tiers

---

## Knowledge Base

A structured memory that agents and the user build up about every asset. Data contract (shared with iOS): `docs/KNOWLEDGE_BASE.md`.

### Articles
- Each article has a kind (Overview, Facts, Procedure, Troubleshooting, Contact, Playbook, Change log), a title, a one-line summary, tags and a Markdown body
- Three places: an asset's own articles; folder articles that every asset in the folder and its sub-folders inherits; vault playbooks that reach assets sharing one of their tags (or every asset when pinned)
- The first Overview on an asset is pinned and shown expanded at the top
- Stored as document entries with `config.kb`, so they sync, back up, team-sync and export like any entry. No schema change
- Hidden from the sidebar tree, folder lists, counts, quick search and MCP `entry_list` / `entry_search`; deleted with their asset

### Asset, folder and vault views
- Asset page: Knowledge and Notes tabs. Knowledge lists own articles by kind, then "Also applies" for folder and vault articles
- Folder page: a Knowledge section with the folder's articles ("Shared with N assets") and recent agent learnings on assets inside it. On a wide pane the entries and the knowledge sit side by side; narrow panes stack them
- Vault Knowledge page (Knowledge button in the Vaults panel footer, first icon after the item count; also View > Knowledge in the app menu): search and four filters on one row (kind, place, editor, and state: active, needs review, due for a check after 90 days, archived). Active lists Needs review first, then everything else, each article once
- Home: an Agent learnings card with recent agent edits and how many wait for review
- Sidebar: a small count badge on assets and folders with articles, with a dot when agent edits wait for review; right-click menu "Add Knowledge Article"

### Article view, history and review
- Articles open as sub-tabs inside the tab they were opened from, like browser tabs: an asset's Info tab, a folder's tab, or the Knowledge page (opened from Home or the review queue, they go to their asset's, folder's or the Knowledge tab). The dashboard stays the first sub-tab, each article tab can be closed, unsaved edits are kept while switching and confirmed before closing, and closing the dashboard tab forgets its articles. An article tab belongs to its vault: when another vault comes to front it stays open with its unsaved edits and offers to switch back to its vault, and the same holds for a document's own tab. Locking or closing a vault drops its articles' unsaved edits, as a lock closes its sessions: a lock or close you start warns first and names those articles, and the tab shows the saved article once the vault is open again. From Home, an article in a vault that is not in front brings that vault to front, then opens; Review brings forward a vault with articles to review when the one in front has none
- Each article has a header: where it lives, its kind, last editor, Mark verified, pin, History, and a More menu that changes the kind and holds Archive / Flag as needs review / Delete. While an agent edit waits for review, the banner's Review is the one primary and Edit is secondary
- Facts and contact articles keep each single line break when shown (one item per line); other kinds follow plain Markdown. The article editor is a padded text area beside a framed preview, and its formatting bar stays on one row, moving its later buttons into a More menu when narrow
- Every content save keeps a revision (the last 20, plus the review baseline). History shows each revision with who saved it and why, a line diff against the current text, and Restore
- Agent edits save at once and show a banner: Review opens a diff against the last reviewed version, then Keep or Undo (Archive for an agent-made article nobody reviewed)
- Articles not verified in 90 days are marked as not checked

### Notes migration
- Notes that look like a knowledge base (400+ characters, Markdown headings, or 3+ numbered steps) on an asset with no articles get a banner: Ask the agent (copies a prompt and opens a new chat in the Chat tab), Split by headings (local, no AI: one article per `##` section, notes kept), or Dismiss
- Agents see the same suggestion in `entry_info` and offer it once

---

## Vault & Credentials

### Encryption
- Conduit encrypts passwords, private keys and one-time password seeds with AES-256-GCM before writing them to SQLite. It derives the personal vault key from the master password with PBKDF2-HMAC-SHA256.
- Names, hosts, usernames and ordinary notes are readable in the working vault file. Use secret chips for sensitive text and restrict access to the file and any synced copies. The backup formats encrypt the entire file.
- **Master password length**: a new vault or a password change needs a master password of at least 8 characters, checked by the main process as well as the window. Unlocking never checks the length, so a vault with a shorter password still opens
- **SSH and RDP logins stay in the main process**: opening an SSH or RDP entry (or reconnecting, or opening it with another stored login) sends only the vault, entry and stored login ids from the window; the main process reads the entry's saved address and login from the vault itself, checks the plan lock, and signs in. An address or login the window sends for an entry is ignored. Copy Password, Auto-type and the entry page's Copy password ask the main process, which copies or types the password itself; the window learns who signs in and whether there is a password or key, never the password, key or passphrase, and the entry page no longer reveals an SSH or RDP password. Quick Connect still sends what the user typed, once. VNC entries open from ids the same way
- **Saved secrets are write-only in the window**: no answer or message to the window part of the app holds a saved password, private key, one-time password seed, secret chip value or old password, for any entry type. The window learns only which secrets are saved. The entry editor and the stored login form leave a saved secret's field empty with "A password is saved. Type a new one to replace it." and a Remove link: a save keeps a secret the user did not touch, replaces it with what was typed, or clears it after Remove (Undo puts it back before saving). The entry page, the editor and the credential picker show the current one-time password, worked out in the main process with its seconds left; the seed never reaches the window. Copy password, Copy code, copying a key, secret chips (Copy and Type) and the sync review's secret versions are copied or typed by the main process. Reveal buttons were replaced by Copy: the entry page, password history, the picker and secret chips no longer show a saved value. Password history shows when, who and the old username, and copies or restores an old password through the main process (Restore asks first and keeps the current password in history). A plain-text `!!secret!!` an older app left in notes or a document reaches the window as a token and shows as "Unencrypted secret"; a save puts the stored value back, and Encrypt now turns it into a secret chip. A stored login picked to open an entry must be a visible stored login, not another entry, a gateway, an article or a secret in notes
- **Copied secrets clear themselves**: every copied password, private key, one-time password, secret chip, old password, sync review secret version, generated password or key and recovery passphrase goes onto the clipboard through the main process. It is marked as concealed for clipboard history tools (the nspasteboard.org concealed and transient types on macOS; kept out of Clipboard History, the cloud clipboard and clipboard monitors on Windows; KDE's password hint on Linux) and is cleared after 90 seconds if the clipboard still holds it, as 1Password does by default. It is also cleared, again only if the clipboard still holds it, when any vault locks and when Conduit quits (the quit waits at most 2 seconds for it). Anything copied since is left alone. A copy made just before Conduit quits is not cleared

### Entry Types
- SSH, RDP, VNC, Web connection entries
- Document entries (markdown notes, runbooks, documentation)
- Standalone credential entries (reusable across connections)
- **Categorized type selector**: New Entry dialog groups types into categories (Connections, Documents, Credentials) with descriptions for each type
- Credential sub-types (Password, SSH Key) open dedicated credential form with vault unlock handling

### Secret Chips (Encrypted Secrets in Notes and Articles)
- Typing `!!value!!` in notes, documents or articles still works: on save it becomes an encrypted secret (a hidden credential entry nested under its owner) and the text keeps only a `{{secret:<id>|Label}}` link. Table rows get a link without a label so the cell stays intact
- Links render as chips showing the secret's name, with copy and type-into-the-active-session buttons; the main process copies or types the value, which the window never receives
- The editor's key button stores a new secret right away (a value, or Generate) and inserts its chip
- The asset page warns when notes still hold unencrypted `!!secrets!!` (Encrypt now) and when encrypted secrets are no longer linked from any text (Clean up, with confirmation). Settings > Vaults > Security has "Encrypt secrets in all notes" for the vault picked at the top
- Embedded secrets never act as inherited login credentials and are left out of credential pickers and lists
- Duplicating an entry copies the secrets its notes link to; deleting an entry deletes them

### Credential Management
- Username/password storage
- SSH private key storage
- Windows domain credentials
- Credential picker for linking to connection entries
- Tags for organization
- **Credential types**: Typed credentials with extensible type system
  - **Generic**: Default type for username/password/domain/private key
  - **SSH Key**: Stores public key and fingerprint alongside private key; auto-set when generating keys via SSH Key Generator
  - Type badge shown in credential list and picker for non-generic types
  - Type selector in credential form (segmented button group)
  - SSH key metadata section (public key with copy button, read-only fingerprint) shown when SSH Key type selected
- **TOTP (One-Time Password)**: Optional MFA/TOTP support on generic credentials
  - TOTP secret encrypted at same level as passwords (AES-256-GCM)
  - Two setup paths: import QR code image, or manually enter Base32 secret key
  - QR code decoder (reads PNG/JPG/GIF/BMP/WebP images via `jsqr` + `sharp`)
  - Live TOTP code preview in credential form with real-time countdown
  - Dashboard display: large monospace code with circular SVG countdown arc and copy button
  - Issuer, account, algorithm (SHA1/SHA256/SHA512), digits (6/8), and period stored as metadata
  - Auto-refreshes every second with visual countdown indicator (turns red at 5s)
  - Works with team vault sync (encrypted with VEK alongside other secrets)
  - MCP tools include `has_totp` flag in credential list/read responses

### Entry Organization
- Hierarchical folder structure (unlimited depth)
- **Create menus**: Right-click the blank area of the sidebar for New Entry ▸ (SSH, RDP, VNC, Web, Document, Command, Password, SSH Key) and New Folder at the top level; works on an empty vault too. The header "+" is a dropdown with the same types, Choose Type… and New Folder. Folders get the typed New Entry submenu, and entries get "New in This Folder". A typed item skips the type picker and fills in the default port; Back still changes the type. Team vault viewers get no create items
- Move entries between folders, by dragging or from "Move to..." in an entry's or folder's menu, which lists the vault's folders (a folder cannot move into itself or what is inside it)
- **Keyboard**: the tree of each vault is one tab stop. Up and Down move (and select), Right and Left open and close a folder or step to its parent, Home and End jump, Enter opens an entry or opens and closes a folder, F2 renames, Delete removes, and Space, the menu key or Shift+F10 opens the same menu a right click does. Moving into a vault's tree brings that vault to front
- **Long names** wrap to a second line inside the Vaults panel and are cut only after two lines, with the full name and file path shown on hover; the vault's trust mark, Team and Startup tags sit on the name's line, and its Lock, Unlock and menu buttons never leave the panel
- **Nested entries**: Any entry can be nested under another entry — e.g. drop a credential onto a web session, an SSH command under a host, a document under a project. Children promote to the parent's container when the parent is deleted, so nothing is orphaned.
- **Multi-select**: Ctrl/Cmd+Click to select multiple entries and folders
- **Batch drag-and-drop**: Drag multiple selected items into a folder (or onto a parent entry) at once, with "N items" badge on drag
- Circular reference protection (cannot drag a folder into its own descendant, or an entry under itself)
- Team vault permission enforcement on batch moves (insufficient-permission items skipped with toast)
- Root drop zone below tree for moving items to top level
- **Recursive folder deletion**: Deleting a folder deletes all its contents (subfolders + entries) with a confirmation dialog showing the total item count
- Multi-delete with count confirmation dialog (Delete/Backspace key)
- Multi-select context menu with batch delete option
- Click empty tree area to clear selection
- Drag disabled in search/favorites flat-list mode
- Favorite/star marking with visual star indicator in tree
- Favorites filter toggle (star button in the vault panel header)
- Independent folder expand/collapse state for all vs. favorites view
- Favorites filter persisted across app restarts
- Sort order customization
- Custom icons (icon picker with library); icons with a twin in the icon packs follow the active pack (see Appearance)
- Custom colors (color picker)
- Tags, descriptions
- Markdown notes with GitHub-style Write/Preview editor, formatting toolbar, and `!!secret!!` syntax for masking sensitive inline text

### Auto-Lock
- Choose **Lock** from a vault’s menu to lock only that vault. **File > Lock all vaults** (Cmd/Ctrl+Shift+L) locks every open vault, including trusted ones. Closing the window to the tray locks every untrusted vault.
- Signing out locks every open vault, personal and team, and closes their sessions. This also happens when the account ends without the Sign Out button: a forced sign-out, a session ended on the server while the app runs (signed out everywhere, removed, expired, or the account deleted or blocked), a session found ended when the window reloads, or another account signing in. The app notices an ended session when the server refuses one of its calls and the account check confirms it, and also checks every few minutes; being offline, a timeout, a server error or a rate limit never signs out. The sign-in screen then says the session ended. Agent questions about those vaults are denied. Vaults opened in local mode (never signed in) stay open when you sign in
- Optional "Lock vaults when idle" in Settings > Vaults > All vaults: Off (default), 5, 15 or 30 minutes, or 1 hour. It locks every vault that is not trusted
  - Any other whole number of minutes stored in settings.json shows as "Custom (N min)" and is kept when Settings is saved
- With idle locking enabled, a screen-lock event also locks untrusted vaults.
- Uses system idle time (checked every 30 s)
- Each vault locks on its own: a lock closes the connections opened from that vault; connections not opened from a vault (a local shell, a quick connect) close once no vault is left open
- **Several vaults open at once**: any number of personal vaults and team vaults can be open together. Opening, unlocking or creating a vault never locks or closes another, or its connections. One vault is in front: the one the screens show. Nothing acts on a vault because it is in front: every screen call, including backups, sync settings, Touch ID, rename and password change, names the vault it shows by its id, and every agent tool names its vault or reaches none (a local shell, a web page or a server typed in by hand records no vault, so only the lock of the last open vault closes it); the app refuses a call whose vault is not open and unlocked ("This vault is not open. Unlock it and try again.") and never acts on another vault instead. Team audit events and the plan's connection limit follow the vault named. The vault switcher marks every open vault "Open"; choosing an open vault brings it to front with no password, and choosing a vault file that is already open does the same. Closing the vault in front brings back the vault that was in front before it, if it is still open. A vault already open is never opened twice: a second unlock of it is refused with "This vault is already open."
- With several vaults open, each personal vault keeps its own device lease, heartbeat and soft lock. On Free, another device taking one vault locks only that vault here; a vault behind the one in front shows a short notice instead of the blocking dialog. When the account's device cap locks every personal vault of this device at once, one notice is shown. An agent question about a vault is denied only when that vault locks
- Each team vault keeps its own sync and its own cloud lock (Pro)
- Each open personal vault keeps its own backups: local backup, cloud backup, the file watcher of a vault opened in place, and the master password they use. Locking a vault, or another device taking it, stops only that vault's backups; the others keep running. Settings > Vaults > Backup shows the backups of the vault picked at its top

### Trusted Vaults
- A trusted vault is one agents may use without asking you to unlock it. Trust is chosen per vault, on this computer only
- **Granting trust**: an open personal vault shows a bordered "Agents ask first" button in its Vaults panel section; clicking it opens "Let agents use <vault>?", which lists in plain words what changes and asks for that vault's master password again. A wrong password trusts nothing. A chat paused because its personal vault locked also offers "Trust it instead": the vault unlocks the usual way first, then the same dialog asks for its master password
- **The Trusted badge** shows on every trusted vault's section, open or locked. One click on it ends trust, with no password; the vault stays as it was (an open vault stays open)
- **Nothing secret is stored for trust**: the settings file gains a record of the vault's id, kind, file, the account signed in when trust was granted, when it was granted and when an agent last used the vault, and nothing else. No password, key or sealed file is written. Saving Settings never grants or removes trust. Renaming a trusted vault's file moves its record with it
- **Team vaults and agent trust**: a team vault can be trusted only when a team admin allows agent trust for the team. Admins turn it on or off with the Agent trust switch in Settings, Team (under Agents); members see the switch there, read only. It is off for every team until an admin turns it on, and only a team admin can change it, so the server refuses anyone else. Each change goes to the team audit log
- Once allowed, an open team vault shows "Agents ask first" like a personal one. The dialog gives the same plain warning but asks for no password, since a team vault has none; Conduit reads the team's setting again before it grants. Each member's trust grant and removal on a team vault goes to the team audit log too
- Conduit reads the team setting when a team vault opens, when Settings, Team opens, before a grant, and every 5 minutes while a team vault is trusted or open. Until it has read it, no team vault counts as trusted. When it reads that an admin turned agent trust off, trust ends on that team's vaults on this computer and they lock like other vaults the next time you step away
- Start unlock lists personal vaults only: a trusted team vault has no master password or Touch ID entry and opens from the vault list with one click, then stays open like any trusted vault
- **Start unlock**: once per app start, after the startup vaults, one prompt ("Unlock your trusted vaults") lists every trusted personal vault still locked, and only trusted ones. One Touch ID (Windows Hello on Windows) opens every listed vault that has it set up, each from its own entry; the others ask for their master password in the prompt. If the prompt fails for any reason other than a cancel (not set up, turned off, no window to show over), each of those vaults asks for its master password too, with the reason under it; a cancel opens nothing and keeps the button to try again. A trusted vault set to open at startup is asked for here instead of in its own unlock dialog. "Not now" opens nothing, chats that need those vaults wait, and the prompt does not come back until the next start; the vaults can still be unlocked from the vault list. A vault whose file now holds another vault is not listed or opened. Nothing is stored for this
- **Trusted vaults stay open when you step away.** Closing the window to the tray and any enabled idle or screen lock leave their sessions open for agents. Chats using a vault that locks pause. To end access now, lock the vault manually. To revoke trust, choose **Stop trusting** under **Settings > Vaults > All vaults**.
- **Trust ends by itself**, and must be granted again, when:
  - you sign out of Conduit on that computer, or another account signs in (every vault there). A vault trusted in local mode loses trust once an account signs in
  - the vault's master password changes: at once on the computer where it changed, and on every other computer as soon as sync learns of the change (sync pauses for the new password, or an unlock takes the new password or an old one)
  - you lose rights to the vault: it belongs to another account (your grace ends, or an unlock is refused), you release it, a team admin turns agent trust off for its team, or you leave the team or are removed from it (only once Conduit has read the team's rows for your account; a read not done yet or one that failed never ends trust)
  - no agent has used the vault for 30 days. Any agent tool call that reads or acts in the vault counts as use (recorded at most once an hour). The days are counted on the wall clock, so time the computer slept counts; the check runs at start, every hour, on waking and when the account changes. A clock set back more than a day before the last use also ends trust
- When trust ends by itself (30 days with no agent use, a master password change, the team no longer allowing it, a different account) a notice names each vault and why; it stays until dismissed. A sign-out you chose shows none. The badge goes back to "Agents ask first". With the window showing, an open vault stays open; with the window closed to the tray, the vault locks, as an untrusted vault would have

### Quick Unlock (Biometric)
- **Touch ID / Apple Watch unlock** (macOS): Unlock personal vaults using Touch ID, Apple Watch, or system password instead of re-entering the master password
- Uses macOS LAContext `deviceOwnerAuthentication` policy via compiled Swift helper binary (supports Touch ID, Apple Watch, and passcode fallback)
- Master password stored encrypted in macOS Keychain via Electron's `safeStorage` API
- Per-vault biometric enrollment — setup prompt appears after first successful password unlock
- Dismissed prompt tracking per vault (switching vaults re-prompts)
- Quick Unlock button in UnlockDialog for manual re-trigger after auto-prompt
- Settings > Vaults > Security: Quick Unlock of the vault picked at the top (macOS and Windows)
- Auto-updates stored password on vault password change
- Stored per vault identity (lineage), with the old per-path key as a fallback, so a synced vault keeps Quick Unlock after a rename or move
- With several vaults open, Touch ID opens only the vault file the unlock screen names, with that vault's own stored password; turning Quick Unlock on stores the password of the vault it names only
- A stored password made stale by a password change on another device is removed, and the user is asked for the new password
- Cleans up biometric data when removing vaults from recents (both the vault-identity key and the old per-path key); "Clear All" removes every stored entry
- Team vaults excluded (VEK-based, no master password)
- Zero new npm dependencies: Electron built-ins plus the compiled Swift binary on macOS and the Windows PowerShell that ships with Windows
- **Windows Hello unlock** (Windows 11, build 22000 or later): the same Quick Unlock with Windows Hello (face, fingerprint or PIN) instead of Touch ID. The prompt belongs to the Conduit window (the window-owned UserConsentVerifier request Windows asks desktop apps to use) and the master password is sealed by Windows for the user's account (DPAPI through `safeStorage`). Start unlock works the same: one Windows Hello prompt opens every trusted vault set up for it; the rest ask for their password. Older Windows offers no Quick Unlock

### Startup Vault and Automatic Unlock
- **Open at startup** (Settings > General): no vault, one personal vault or one team vault when Conduit starts. "Last team vault used" (team members) keeps the old rule: reconnect to the last team vault used
- **Several vaults at start**: "Open at startup" in a vault row's menu in the Vaults pane (or the vault menu's recent list) adds it beside the others; "Stop opening at startup" removes only that vault. A row that opens at start shows a Startup tag. Settings > General then shows how many open and which; picking one vault there replaces the list
- At start, every vault with a saved unlock opens by itself, one after another, then team vaults, then each vault without one shows its own unlock prompt, one at a time (Touch ID starts by itself when Quick Unlock is on for that vault). The first vault that opened comes to front. A missing file is named in a toast and the others still open
- A personal startup vault goes straight to its unlock prompt; Touch ID starts by itself when Quick Unlock is on
- **Unlock automatically at startup** (checkbox in the unlock dialog, or Settings > Vaults > Security): that vault opens at start with no password, and joins the startup vaults if it was not one
  - Turning it on needs the master password or Touch ID at that moment and shows a warning first
  - The master password is sealed with the operating system's secret store (macOS Keychain, Windows DPAPI, GNOME Keyring or KWallet on Linux), keyed by vault identity (lineage) and tied to the Conduit account that turned it on; never in settings.json. The folder is `{dataDir}/auto-unlock/` on macOS and Linux (excluded from Time Machine) and under `%LOCALAPPDATA%` on Windows (never roams)
  - Not offered, and never re-saved, when the secret store is missing, or on Linux without a real keyring (`basic_text`)
  - When the secret store gives Conduit no key at a start (a refused or cancelled prompt, or a Linux keyring that is locked or not running), automatic unlock waits: the vault asks for its password and the saved unlock is kept, unless you sign in again before restarting. On Linux, a saved unlock sealed while there was no keyring key is removed, because anyone could open it
  - Per vault: each startup vault keeps its own saved unlock. Turning it on for one vault leaves the others; turning it off, a stale password, Stop Opening at Startup, Remove from Recents, release or Make my own copy forget only that vault's. Choosing a single startup vault in Settings forgets the saved unlocks of the vaults that stop opening
  - A setting from before several vaults could open (one startup vault, or none) keeps its form on disk and opens exactly as before
  - Runs once per start, and when the window opens again after being closed while an automatically opened vault was open (only the vaults that opened by themselves and were not locked since open again); after Lock, the idle lock or the screen lock, the password or Touch ID is needed until Conduit starts again
  - Never takes over: every device limit, ownership, sign-in and update check shows its normal dialog; Cancel there opens no vault
  - A saved password that no longer works (changed on another device) is deleted at once; the normal prompt shows with a note and a checkbox to save the new one
  - Re-saved after a password change on this device or learned through sync; follows renames and moves
  - Turned off by Remove from Recents, Clear All, Sign Out, any change of signed-in account (these two forget every vault's), releasing the vault and Make my own copy (the copy takes the vault's place among the startup vaults)
  - After an automatic unlock, external agents can use the vault at once if "Allow external agents" is on, under the external agent approval mode; with it off they stay refused
  - A small open-lock icon beside the vault name while it is on, a short toast after each automatic open, and a "Startup" tag on the vault's row in the Vaults pane
  - Hold Shift (or Option on a Mac) as Conduit starts, click "Skip" on the opening screen, or start with `--no-startup-vault` to skip it once (every startup vault still to open is skipped)
  - All plans; desktop only (iOS already reopens with Face ID or Touch ID). Uninstalling Conduit leaves the data folder, and the sealed entry, in place
- Packaged builds turn off the Electron debugger and `NODE_OPTIONS` fuses and require an integrity-checked `app.asar`, so another program cannot run Conduit's signed binary to read the secret store

### Vault Management
- **Vault menu on every row**: right-click a vault in the Vaults panel, or use the "..." button that shows when you point at it. Every item acts on the vault of that row, never on the vault in front. Items show only where they apply: Unlock (locked rows) or Lock (open rows), Rename, Change password (personal vaults), Vault settings (team vaults), Show in Finder (personal vault files), Close vault and Remove from list
- **Rename Vault**: Rename personal or team vaults from the vault's menu while unlocked; personal vaults rename the `.conduit` file on disk, team vaults update the name on the server (vault admin or team admin required)
- **Close vault**: locks the vault the same way Lock does (sessions close, the device lease or cloud lock is released) and also stops it opening at start, so it shows as a locked row and a restart does not reopen it. Works for the vault opened at startup too. When the last open vault closes, the window stays as it is and the Vaults pane says "No vault is open" with New Vault and Open Vault File
- **Remove from list**: closes the vault if it is open and takes its row out of the panel, after a confirm that says the file is not deleted. A personal vault leaves the recent vaults (its Touch ID entry and startup entry go with it) and stays on disk; a team vault is hidden on this computer only and comes back from the vault menu at the top of the Vaults pane or when opened. Trust for agents ends in the same step, so the vault is not offered at start or used by agents; removing a vault from the recent vaults menu, or clearing that list, ends trust the same way. If trust can't be cleared, the vault stays on the list and an error says so
- **Vault settings...** on every open vault's menu opens Settings > Vaults > Security on that vault; a team vault's "Members and access..." opens its members, folder access and activity. "Open at startup" and "Stop opening at startup" are on the menu too
- **Settings > Vaults**: All vaults (auto-lock, and the Trusted vaults list with Stop trusting), then Security, Backup and Sync with a vault picker at the top. Each page changes only the vault picked there; picking a vault also brings it to front, so the sync screens and footer show the same vault
- **Banners name their vault**: a vault open on another device, owned by another account, or needing an update shows its own banner by name ("Lab is open on another device."), one per such vault; Close vault and Use here instead act on that vault. The grace and shared notices of another account's vault show for each open personal vault
- **Saving**: there is no Save command. Every change is written as it is made and locking closes the vault's database, so the file is always current

### Local Backup
- Encrypted local folder backup with AES-256-GCM (domain-separated from cloud/vault encryption)
- User-selectable backup folder via native OS folder picker
- Debounced automatic backup on vault mutation (5s after last change), for each open vault on its own
- **On or off for each vault**: turning local backup on or off, the folder and the retention belong to the vault picked in Settings > Vaults > Backup; another vault's backups never start or stop with it. Builds before this kept one setting for every vault: after the update, each vault that was backing up under it keeps the same folder and retention at its next unlock (a vault this computer knew then, or one whose backups are already in that folder). A vault made later starts with backup off
- A folder can be shared by several vaults: each file carries its vault's id, so two vaults never replace each other's backups, and each vault lists and prunes only its own (files from before this keep showing for every vault)
- Manual "Back up now" trigger (cloud backup has "Upload now")
- Configurable retention period (default 30 days) with automatic pruning
- Atomic writes (write to .tmp, then rename) for crash safety
- Backup file list with timestamps, sizes, and per-file delete
- Periodic prune every 6 hours for long-running sessions
- Descriptive error states (ENOENT, EACCES, ENOSPC)
- No authentication required — works with just the master password
- Dedicated "Backup" settings tab consolidating all backup functionality

### Multi-Device Sync (Personal Vaults)
Full design: `docs/MULTI_DEVICE_SYNC.md`. Code: `electron/services/sync/` (merge engine) and `electron/services/vault-session/` (device leases and limits).
- **The vault file is the transport**: keep a personal `.conduit` vault in iCloud Drive, OneDrive, Dropbox, Google Drive or a network share and open it on several devices. Sync data lives inside the file; Conduit's servers never hold vault content
- **Private working copy**: each device edits a private copy in app storage and publishes whole-file snapshots to the shared file, so no `-wal`/`-shm` files are left in cloud folders
  - A publish keeps the shared file's permission bits (a new shared file is owner-only), and the local sync folder is owner-only. Windows ACLs set on the shared file are not copied
- **Per-field merge on every plan**: edits from different devices merge field by field. Plans only limit how many devices can have a vault open at once
- **Conflict queue**: two devices setting the same field differently creates a conflict for the user to pick. Sidebar shows "N to review", tree items get an amber dot, and the entry view and editor show each conflicted field inline
- **Conflict review panel**: pick a value per field; appearance fields (icon, color and similar) come preselected to "Keep newest"
  - Notes and documents show every version in full with line breaks; locations and linked credentials show folder and item names; favorites and tags read Yes/No and Tagged/Not tagged
  - "Enter a different value" is offered for text fields only; a document or setting typed here is stored as valid JSON
  - Saving from the entry editor sends only the fields you changed, so a choice made in the review panel meanwhile is kept
- **Recently deleted**: deleted items keep a tombstone until "Delete permanently" (with a confirm); they can be restored
  - "Delete all permanently" is off when every listed item is already erased
- **Safety nets**: pre-merge snapshots with a targeted undo for large changes, a preview before restoring a backup into a synced vault, and a preview before merging any copy that could revert or delete data
  - Undo reports what it restored: one change per item brought back plus one per field set back ("Undid 13 changes." for a folder and its 12 entries)
  - A large delete that arrives together with a master password change (entering the new password, a change found at unlock, a change by an older app, or picking between two changes) is snapshotted the same way, so Undo works for it too
  - A backup rollback counts the same way, as its preview lists it: one per item deleted or brought back and one per value replaced ("Rolled back 2 changes." for one entry and one password)
  - The merge preview says what Merge will do: for a copy with sync history it applies the copy's edits and deletions, and only items your vault also changed come back for review
- **Other copies**: cloud "conflicted copy" files and duplicates are found and merged only when that is safe; everything else is offered for review. No file is moved or deleted without a click
  - A copy that only another device had open (its presence, no edits) counts as "Nothing new": listed under Other copies, no notice. A copy this device cannot count (another password) says it "may hold changes" instead of "0 changes"
- **Older desktops' side files** (`-wal`/`-shm` next to the shared file) pause publishing until "Conduit is closed on my other computers"; publishing resumes right after that click, even while other devices' session rows still show the side-files flag they reported before it. A flag reported after the click (timed by the row's heartbeat, so also from an idle device) pauses again, and a flag that clears at a heartbeat starts a sync at once
- **Where a device syncs**: the devices list names the provider ("syncs in iCloud Drive"); a macOS `/Volumes/...` path or a Windows network share reads "syncs on an external or network drive"
- **Moved or renamed shared file**: after 30 s missing, a device rebinds by itself when exactly one file of the same vault with a normal name is in the folder (toast with Undo); otherwise it offers Locate, Keep working and Save a new copy here. The app's vault path, the recent vaults list and the window follow the new file, so a relaunch opens it. Renaming from the vault's menu renames only the shared file
- **Older apps**: edits made by older Conduit builds (desktop 0.17 and earlier, iOS 1.0.5) are absorbed on the next read
- **Master password changes**: a change on one device reaches the others; they ask for the new password, and for the previous one when needed. After "Later", a banner keeps "Enter password" one click away while syncing is paused
  - Change Password on a synced vault offers "Also permanently delete items in Recently deleted", which erases them on every device (recommended when the old password may have leaked)
  - After a password change, made here or adopted from another device, the private copies this device keeps beside the working copy no longer open with the old password: undo snapshots are re-encrypted with the new one (Undo keeps working; their full copies are dropped), copies waiting for review are re-encrypted or sealed with it (they still merge), and the first-sync baseline, quarantined damaged files, moved-aside side files and staged copies of the shared file are removed. A copy waiting for review that no key on the device opens any more is removed with a notice
- **Waiting for the drive**: while the cloud drive has not delivered another device's latest changes, a dialog or banner says so
- **Settings > Vaults > Sync**: plan line, then for the vault picked at the top: Sync now, devices list and review tools. Sync is always on; there is no user-facing on/off switch, because turning the engine off would let a signed-out Free device skip the one-device rule
  - Support can still turn sync off on one device (`personal_sync_enabled: false` in settings.json, or the `sync_set_enabled` channel, which refuses while changes are unpublished). The Vaults pane then marks locked recent vaults with "Changes not yet synced" and warns, while no vault is open, when changes exist only on this device (Turn sync back on / Export them)
- **Server kill switch**: the `personal_sync` plan key set to `paused` stops merging and publishing; every edit stays in the working copy
- **Backups of synced vaults** are taken from a snapshot of the working copy
- Team vaults are unchanged: they keep team sync and never use the personal engine or device leases

### Device Limits (Personal Vaults)
- **Rule**: a personal vault can be open (unlocked) on `vault_max_open_devices` devices at once. Free (also signed-out and local mode) = 1; Pro and Team = unlimited
- **Signed in**: a server lease in `personal_vault_sessions` (90 s time limit, 30 s heartbeat, Realtime for fast notice). Signed out: an owner claim stored inside the vault file
- **Open on another device**: the unlock shows which device has it and offers "Use here instead"
- **Soft lock when displaced**: the other device shows "Opened on iPhone. Saving your last changes..." while it saves and publishes, then locks the vault. Its open terminals, RDP, VNC, web sessions and running commands keep running. MCP vault calls get a locked error with reason `open_elsewhere`
  - The notice names the device that took over, also on its first take-over (the name is asked from the server when this device has not seen that device yet), and says what keeps running ("Your 1 open connection and 1 AI task are still running.")
  - Busy counts shown to other devices: open connections, and AI tasks only while they run (a chat turn in progress, or an agent terminal that had input and then input or output in the last 2 minutes). An idle terminal chat is not a running task
- **Offline never locks anyone out**: without a server answer the app uses the last confirmed limit; a cached Pro plan is honored for up to 7 days offline
- **Plan downgrade**: extra devices are displaced, keeping busy devices first, then the most recently active
- **Session conflict on reconnect**: a dialog with a 60 s countdown; with no answer this device soft-locks. If the server cannot be reached, the device keeps working
- The lease is released on lock, window close, quit (also before an update installs, since the Windows installer does not wait) and sign-out (released before the account signs out, while the server can still be reached)
  - A lock or quit during an unlock cancels its waits and closes what it opened, so the vault never ends up unlocked after a lock. A lock during a displaced save waits for that save
- **Dev testing**: `CONDUIT_DEV_VAULT_DEVICE_LIMIT` (for example `-1`) forces the device limit in unpackaged builds when no confirmed server answer applies, so two signed-out dev builds can test concurrent sync without the backend. Packaged builds ignore it
- **Dev testing offline**: `CONDUIT_DEV_APPWRITE_ENDPOINT` (an http(s) loopback URL such as a local proxy) replaces the preview Appwrite endpoint in unpackaged builds, so one test instance can lose the backend while others keep it (`scripts/verify` uses it). Packaged builds and the production environment ignore it

### Vault Ownership and Plan Limits (Personal Vaults)
Full design: `docs/PLAN_ENFORCEMENT.md`. The server decides every limit; the app shows the answer.
- **One owner per vault**: the first account that opens a personal vault online owns it. Another account can use it for 14 days (per vault and per pair of accounts), with a banner: "This vault belongs to another Conduit account. You can use it until {date}." and [Switch account], [Try Team free], [Make my own copy]
  - The owner sees "Another Conduit account is using this vault until {date}." with [Release this vault...]. Both banners hide with [Later] for the rest of the day
  - After the 14 days the other account gets "This vault belongs to another account" at unlock (no access, not even read only). An open vault locks with "This vault belongs to another Conduit account. Your open connections keep running."
- **Make my own copy**: from the not-owner dialog, forks this device's working copy (with edits that never reached the shared file) or the shared file into a new vault with a new lineage. The Save dialog opens next to the original, so the copy syncs like the original did. The verified key is kept in memory for 10 minutes only
- **Release this vault**: Settings > Vaults > Sync shows "Owner: this account." and [Release this vault...]. The next account that opens it becomes the owner; opening it again first keeps it yours. Allowed 7 days after becoming owner ("You can release this vault on {date}.")
- **Owner tag in the file**: `_sync/owner/account` holds a hash of the owner's account (never the email). Offline, a device of another account gets "Connect to the internet so Conduit can check who owns this vault"; signed out, "Sign in to open this vault". The owner's own devices keep opening offline through a cached owner check
- **Device cap**: at most 5 devices with any personal vault open per account (Free, Pro and Team; team vaults do not count). A sixth device sees "Too many devices" and [Use here instead] locks the least recently used device ("Your plan allows 5 devices at once, so your vaults locked here." on that device)
  - A Free take-over that would also pass the cap says which other device locks too
- **Minimum app version**: the server can require a newer app. Unlock shows "Update required" with [Update Conduit]; an open vault locks with "Update Conduit to use this vault." MCP calls get `VAULT_LOCKED` with reason `not_owner` or `update_required`
- **Team invite accept** goes through the website (bearer token), which reserves the seat and updates billing. A full team or ended plan shows the website's reason in a toast

### Team & Shared Vaults (Zero-Knowledge)

> **Availability in 1.0.0** · Existing team vaults open and sync. Creating a team vault, changing its membership or roles, and rotating keys are paused during the service upgrade. The administration features below require server support.

- **Zero-knowledge encryption**: X25519 identity key pairs per user-device, ECIES VEK wrapping
- **Vault Encryption Key (VEK)**: Per-vault 256-bit AES key, wrapped individually for each authorized user
- **Recovery passphrase**: a random 28-character lowercase code (140 bits) in groups of four, for cross-device key backup; typed back in any case, with or without dashes or spaces. A user whose backup was made with an older 6-word passphrase sees "Make a new recovery passphrase" in Settings, Team on a device that holds their team key; the new code replaces the backup and the old passphrase stops working
- **Device authorization**: Approve new devices from existing ones via device-to-device key transfer. The new device shows a 12-letter code; the approving device sends the key only after the user types that code
- **Safety numbers**: Each team identity key has a safety number (Settings > Team shows yours; a vault's Members shows each member's). The first key used for a teammate is pinned on the computer (when a teammate lists several keys, the newest one, and its safety number is the one shown); a vault key is never wrapped to a different key for them, and a notice names them until you compare the new number with them and trust it. Adding someone to a vault uses only the key whose number was shown
- **Team entity management**: Teams with admin/member roles, invitation system with accept/decline
- Team members open shared vaults with their own keys. No shared password is needed.
- **Entry-level cloud sync**: Appwrite Realtime for live entry/folder updates across devices (rows reach only members of that team vault). Edits from the same account's other computers and phones arrive live too; a device's own writes coming back change nothing, and a row never replaces a local change still waiting to upload
- **Offline mutation queue**: Queues changes when offline, flushes on reconnect (1000 op cap). A lost link mid-upload keeps every unsent change queued, in the team vault file across a quit; a change the server refuses backs off and gives way to the server's copy. Deleting a team folder deletes its subfolders, entries and history on the server too
- **Optimistic concurrency**: Version-checked writes with last-write-wins conflict resolution
- **Full reconciliation**: Periodic 5-minute sync to catch missed Realtime events, deletes included; it compares the server's time for a row with the server time this device last held, never with this computer's clock. Linked credentials and credential types sync with their entries
- **Team vault key rotation**, when enabled, requires both team and vault admin rights. The server updates encrypted entries, password history and member keys together after checking the version and membership. A change too large for a single transaction stops before anything is written. Reopening migrates an older local cache and keeps pending edits.
- **Pro vault locking**: Exclusive lock with 60s TTL and 30s heartbeat (Team plan: concurrent access)
- **Network share advisory locking**: .lock file with stale detection for shared-drive vaults
- **Network file watcher**: mtime polling (3s) for network paths, fs.watch() for local paths
- **Folder-level permissions**: Admin/editor/viewer roles per folder with restrict-only inheritance (folder overrides can only downgrade, never escalate beyond vault role)
- **Audit trail**: Fire-and-forget logging of all team vault mutations (entry/folder CRUD, member add/remove/role change, vault create/access/key rotation, folder permission grant/revoke, invitation accept/decline), log viewable by admins (filter by group: All, Entries, Folders, Members, Vault, Permissions, and single event types from an Event types menu), 2-year retention policy with automatic server-side purge. The server writes each row's actor email from the signed-in account, so a row cannot name someone else
- **Sync status indicator**: Real-time sync state in sidebar (synced/syncing/offline/error)
- **Team invitation banner**: Amber notification in sidebar for pending team invitations (shown once the account's email address is verified; the server matches invitations only to a verified address)
- **Unified vault switcher**: Combined personal and team vault dropdown with active indicator, member counts, and quick-switch between vault types
- With administration enabled, an admin can create a team vault from the desktop. Conduit generates identity keys if needed.
- With administration enabled, vault admins can add team members, change vault roles and remove members. A vault must retain an admin.
- **Identity key onboarding**: Auto-detect new devices that need identity key setup, with recovery passphrase entry or device-to-device authorization
- **Team vault context bar**: Theme-aware accent bar shown when a team vault is active, displaying sync status, member count, and quick-access buttons for members/audit/settings
- **Theme-aware team indicators**: Team vault accent colors derived from the active color scheme (Modern, Ocean, Ember, Forest, Amethyst, Rose, Midnight) via CSS custom properties
- **Device authorization approval**: Auto-polls for pending device auth requests every 30s, shows approval dialog on existing devices where the user types the code shown on the new device to approve, or denies
- **Folder permission editor**: Right-click folders in team vaults to manage per-member permissions (admin only) — add, change role (filtered by vault role ceiling), or remove access
- **No vault open**: the window keeps the chat app (Chats list, Chat tab, account footer). The Vaults pane comes forward and says "No vault is open. Select a vault to get started" with New Vault and Open Vault File, the startup team vault's error with Retry, and below it the recent vault files and team vaults as locked rows with Unlock; the vault menu at the top of the pane lists every recent vault and team vault. First run, Lock, Lock All, Close of the last vault and a skipped startup vault all land here. Auto-connects to the last team vault for team-plan users when online
- **Vault settings dialog**: Centralized tabbed dialog (Members + Folder Permissions) accessible from context bar, replaces separate member/permission dialogs
- **Team admins join vaults by hand**: A vault's Members lists the team admins not in it, with their safety numbers and Add as admin. When a vault admin opens a vault that team admins wait to join, a notice names them with Review. Opening or creating a vault never shares its key on its own
- **Client-side permission enforcement**: Viewers see disabled create buttons, filtered context menus (no edit/delete), read-only warning banners in dialogs, and lock icons on restricted folders
- **Effective role computation**: `min(vault_role, folder_override)` with restrict-only semantics: folder permissions can only downgrade access, enforced both client-side and by the server (`api` function trigger). A folder held to viewer also keeps its own place: the server refuses moving, renaming or deleting it, or filing a folder or password history under it
- **Cascading role downgrade**: When a vault member's role is reduced, folder permissions exceeding the new ceiling are automatically pruned
- **Pro vault lock dialog**: When a Pro-tier user tries to open a vault locked by another user, shows lock holder info with a Try Again button and a See plans link
- **Admin onboarding card**: Dismissible sidebar prompt for team admins with no vaults, guiding first vault creation
- **Empty state guidance**: Non-admin team members see helpful text explaining that admins create vaults; Team settings shows admin names to contact
- **Network vault indicator**: Auto-detects vaults on network shares and shows a network icon in the vault switcher with tooltip
- **Vault entry isolation**: each open vault keeps its own entries, folders and credentials in its own section of the Vaults panel; nothing moves or is looked up across vaults
- **Vault context in dialogs**: Entry and folder creation/edit dialogs show which vault the item will be saved to (personal vault filename or team vault name with badge)
- **Team vault empty state**: Fresh team vaults display a dedicated empty state with guidance text instead of the generic "No entries yet"
- **Team vault tier skip**: Team vault entries are exempt from personal tier connection limits

### Cloud Backup
Whole-file encrypted backups to the server's `vaults` storage bucket. This is a backup, not the sync transport (see Multi-Device Sync).
- Pro and Team only (`cloud_sync_enabled` plan key); the Backup tab shows a "Pro and Team" badge
- Plan checked on enable, on every restore, when the service starts at unlock, and before each upload, so a downgraded account stops uploading. Each check reads the plan from the server again (the profile loaded at sign-in can be an hour old), so a downgrade while the app is open stops uploads at the next upload or unlock and a press of the toggle is refused with "Cloud backup needs the Pro or Team plan."
- Periodic automatic backup and manual trigger
- Mutation tracking for incremental backups
- Restore from cloud backup with master password validation
- A restore (cloud or local) goes into the vault the backup came from, read from the backup itself: into that vault when it is open, even behind another vault, and only that vault is locked for a whole-file replace. A backup is never written over another vault, open or closed; such a restore is refused with "This backup is of another vault. Open and unlock the vault it came from, then restore it again."
- Restoring into the vault the sync engine is running offers a preview, a rollback, or restore as a new vault (a plain file overwrite would be undone by the next merge). A synced vault that is not open is refused with "Open and unlock this vault first". Private vaults (inside the data folder) keep the whole-file replace
- Enable/disable toggle (persisted in vault metadata); the new-vault form's "cloud backup" box (checked by default on Pro and Team) turns it on at creation, and a vault turned on while empty uploads its first backup after its first edit, so no backup is of an empty vault
- Backup snapshot names carry milliseconds and a random tag, so two uploads in the same second each keep a snapshot
- Cloud backup status indicator (idle, syncing, synced, error)
- Time-based backup retention: 14 days (Pro), 6 months (Team)
- Automatic pruning of backups older than retention period, also when a snapshot upload fails
- Snapshot cap per vault (`max_cloud_backups`: Pro 25, Team unlimited): the oldest snapshots are removed before a new one, so at most the cap remain. A refused snapshot shows "Cloud backup is full. Conduit removes the oldest backup before the next one."
- Vault cap per account (`max_cloud_backup_vaults`: Pro 10, Team unlimited): a new vault past it shows "Cloud backup is full: your plan backs up 10 vaults. Remove an old vault's backups to back up this one."
- The server refuses uploads from a plan without cloud backup; the status line reads "Cloud backup needs Pro or Team. Your earlier backups are still here." with a See plans link. Team members may back up whatever their tier row says
- Backup Manager groups cloud backups by vault and date. Restore to the original vault or choose a new file when available. A backup cannot replace a different vault.

---

## AI & Chat

The Chat tab runs Claude Code or Codex using the user’s own installation and provider account.
Native chats use Conduit’s interface and MCP tools. Terminal chats show the agent’s own interface. Terminal chats and every other CLI agent terminal end when the account signs out or
another account signs in: their programs stop and the next account sees none of them.

### Engine Architecture
- CLI engines: **Claude Code** and **Codex**, each running under the user's own subscription.
- Claude Agent SDK integration: async generator streaming with rich structured output
- Codex chats: one `codex app-server` (JSON-RPC over its stdio) serves every open Codex chat, so several chats stream replies at the same time; it starts with the first Codex chat and stops when the last one closes. Each chat:
  - runs in Conduit's own empty folder (`codex-chat` in the data folder); Conduit writes no project config for it, in that folder or in the user's projects
  - is sent Conduit's full settings on every start (and again on resume and fork): the built-in shell, file viewer, image, goal, memory, web search and sub-agent tools are off; approvals go to the user, never an AI reviewer; the sandbox is read-only; the user's own hooks, plugins, apps, skills, notify program and reasoning effort are cancelled; and each of the user's own MCP servers, read by name from Codex's `config/read`, is turned off for the chat
  - gets Conduit's own MCP server under a name none of the user's servers has (`conduit_app`, or `conduit_app_2` and on if taken), with its own agent session token and a 3600-second tool timeout
  - does not start when Codex's answer shows a setting it did not take (approvals going to a reviewer, a sandbox that can write or reach the network, or instruction files of its own such as a global `AGENTS.md`), and says which
  - says no to every request Codex makes to change files, run commands or get more access, granting nothing and never an "always" choice, and tells the user in the chat; any other request Codex sends gets an error, so the chat never waits on an answer that never comes
  - asks Conduit before every call of Conduit's tools: each tool is set to ask (`approval_mode = "prompt"`) whatever its class, and the chat's approval mode, its "This asset" answers or the user decide in Conduit, as for a Claude chat. Codex gets accept or decline only, never a choice it would remember. A question waits with no time limit and costs no model requests; it goes away when Codex stops waiting (the reply was stopped), when the turn ends, when the chat closes or when its app-server stops, and nothing runs. The chat's session token is the chat's in the main process, so its requests are checked there like a Claude chat's (vault reach first, then the pass the answer opened, the mode or a "This asset" answer), and sessions it opens belong to the chat. Deny's note is kept with the chat but does not reach Codex, which is told only that the user said no
  - shows a plain "Sign in by running `codex login`" message when a reply fails on the sign-in
- The providers are labelled **Claude** and **Codex** on screen. Nothing from either ships inside Conduit: the packaged app leaves out the Agent SDK's own Claude Code packages, and every chat runs the user's own install
- Install check (Settings, Chats and agents, "Providers on this computer"): for each provider, where its program is (PATH first, then the folders the installers use, so an app opened from Finder still finds `~/.local/bin/claude`) and its version against the tested one; "Check sign-in" also asks how it is signed in: "Claude subscription", "Anthropic API key", "ChatGPT plan", "OpenAI API key", "Cloud provider account", or "Not signed in", with plain help to install, update or sign in. Claude is asked with `claude auth status --json` and Codex with `account/read`; the email, organisation and user id they also report are never kept or shown. Conduit never shows a provider login screen
- Supported versions: Claude Code from its stable channel's version (2.1.332) up to the one the provider stand-ins were recorded with (2.1.335), and Codex 0.173.0. On an older version no chat starts, and the message names the version needed and how to update. On a version newer than the recorded one the chat starts with a quiet note, once per version. A chat whose first message could not start it is not kept: the pane goes back to a new chat with the reason shown
- The programs run with an environment Conduit builds from a short list (home, user, PATH, temp folder, locale, the program's own config folder, proxy settings), so a stray `ANTHROPIC_API_KEY` or other key or token in Conduit's environment never beats the user's own sign-in
- Your own API key: Conduit never asks for, stores, shows or passes on a provider key. To use one, sign the program itself in with it (`claude auth login --console` for Claude Code; `printenv OPENAI_API_KEY | codex login --with-api-key` for Codex), and the program keeps it. Settings, Chats and agents gives that one-line help under each provider not already on a key, and "Check sign-in" then shows "Anthropic API key" or "OpenAI API key"
- A chat shows the sign-in method its start-up reported ("Signed in with Claude subscription"), read from the account and the login end date, not from the API key source alone
- Claude chats run in the Chat tab (see Native Chats below)
- Approval flow for agent operations, inline in the chat: the tool call's row that waits opens into its question in place (Action, Asset, Vault, Why; Allow once, This asset, Deny, with Deny first on an always-ask action; Deny takes a note in place), then folds back into a normal tool row that says who answered ("You allowed it here", "Allowed on iPhone with Face ID, Touch ID or the passcode", "Denied on iPhone" with the note, "Conduit stopped waiting"); saved and reopened chats keep those lines. A question with no tool row (a secret a call reveals or types, a Codex question no running call matched) shows as a card at that point and shrinks to a one-line receipt once answered. Scrolled away, the jump to latest button gets a small amber dot and brings the question into view. A paired phone shows the same (`toolCallId` and `by` in `docs/REMOTE_LINK.md`)
- Default working directory for agent sessions

### Native Chats
- The Chat tab, right after Home in the middle pane (first while no vault is open), holds a chat with Claude or Codex, picked in the empty chat or from the model button in the message box. The first message starts the chat; the reply streams into the pane as it comes. The header holds only the chat's name, whether it is running, and New chat. A chat keeps its provider for life; to use the other one, start a new chat. The empty chat shows the chosen provider's logo large above "Chat with Claude", and its Claude | Codex switch carries each provider's logo, as the chat list rows do. Claude and Codex chats show the same way: both report the same chat events (`electron/services/chats/chat-events.ts`) through one chat host
- **Model button**: the bottom row of the message box holds the chat's controls, left to right: the model button (provider logo, "Claude · Sonnet", and the effort when it is not the default), the approval mode and the vaults the chat can reach as small pills, then Send. The model button opens one compact menu with a fixed maximum height that scrolls inside: the chat's provider's current models with a line on each and a tick on the current one, then Effort (showing the level in use), More models (older models, when the provider lists them) and, in a new chat, the other provider, each a row that opens a side menu, and the sign-in method when the provider reports it. The Effort side menu explains effort in one line, lists the levels the model takes, tags the provider's own default as Recommended and Max as the one that uses limits fastest. In a new chat a model of either provider can be picked; a started chat lists only its own provider. Side menus open on hover, click, Enter or Right, on whichever side has room, and stay inside the window. The menu opens on the ticked item, moves with the arrow keys, picks with Enter; Left or Escape closes a side menu, and Escape closes the menu with the focus back on the model button. After a pick the focus goes to the message box. In a narrow pane the provider name and "Can reach" give way to their icons, and the controls wrap onto a second line before Send would move
- **New chats defaults** (Settings, Chats and agents, New chats): the provider a new chat starts on (or the last chat's provider, the default), and per provider the model and an effort for each model, set from the same menu as the chat. A new chat, a new scheduled chat and a chat a paired phone starts take them; picking another model in a new chat brings that model's effort. Unset values start a chat on the provider's own default model and effort, as before. Saved in `settings.json` as `chat_defaults` and read back checked: a model no longer offered or a level the model does not take reads as unset
- A Codex chat in the Chat tab is a Codex chat as described above, on the same shared app-server; its thread opens with the first message
- Model per chat: a new chat, Claude or Codex, picks its model from the model button before the first message, and the first message starts on it. A new Claude chat offers Default, Opus, Sonnet and Haiku; once started, its menu lists the models its own Claude Code reported (no extra request, no user settings), keeps the one picked even when that list does not name it, and changes the model mid chat in the same process. A Codex chat offers Codex's default or a model from the tested Codex version's catalog; once started, its menu lists the models Codex's app-server names (`model/list`, else that catalog) and a change goes with the next turn (`turn/start` `model`). Either way the change takes effect from the next message: a reply that is running finishes on its model. The chat shows a faint note, "Switched to Opus.", or while a reply runs "Switched to Opus. The reply that is running finishes on Sonnet."; the same kind of note follows a change of effort ("Effort set to High."), approval mode ("Approval mode: Full auto.") or reach ("Can reach: Work, Lab.") after the first message. The rule and words are in `electron/services/chats/chat-change-notes.ts`, with vectors shared with the phone in `electron/services/chats/__vectors__/chat-change-notes.json`
- Effort per chat: the model button's menu has an Effort row under the models that opens the levels, for Claude and Codex. A new Claude chat offers Default (Claude Code's own) and Low, Medium, High, Extra high and Max; a new Codex chat offers Low to Max and runs on Medium. It is picked before the first message (Claude Code starts with `--effort`, a Codex thread opens with `model_reasoning_effort`) and changes between replies in both: a Claude chat tells its running Claude Code through the Agent SDK's flag settings, a Codex chat sends the new level with its next turn. A started Claude chat offers only the levels the model its Claude Code listed takes (Opus 4.6 and Sonnet 4.6 leave out Extra high; Haiku 4.5 takes none, so the menu says the model has no effort setting), and a model change that drops the picked level goes back to Default. The main process checks every effort against a fixed list and the model's own levels. The effort is saved with the chat (an `effort` event and the `conversation` event), shows again after a restart and is used when Continue resumes the chat. A scheduled chat has Model and Effort fields in its dialog and each run starts on them; an agent changing other parts of a scheduled chat keeps it.
- **Tool rows lead with what the call did**: a tool call in the transcript shows the command, path, address or entry name as its main line (the first of `command`, `summary`, `url`, `path`, `query`, `name` and `target` in the call's input, the same words the phone shows) with the tool's name small under it; a call that names none shows the tool's name alone. The status icon, the one-line failure and the expanding output stay. A call you denied reads "Did not run" with a stop icon and no failure line
- **Copy on your messages**: hovering one of your messages shows a Copy button beside Rewind; it copies the message's text and says so in a toast. A chat that ended, where Rewind is gone, still has Copy
- **Stop**: while a reply runs, the message box's Send button turns into Stop. Stop asks the provider to end the reply (Claude's interrupt, Codex's turn interrupt); the reply ends as finished, a quiet "Stopped." note is added to the transcript, the chat is saved as usual and takes the next message. A question the agent was waiting on goes away. Esc in the message box does the same while a reply runs (an open menu or dialog takes Esc first; nothing happens while an input method is composing), listed in Keyboard shortcuts. A paired phone can do the same with the `chat.stop` request (`docs/REMOTE_LINK.md`); a phone that does not send it is unaffected
- Start a chat about this asset: offered on the entry's menu in the Vaults panel and on a bar over manual SSH, RDP, VNC and web sessions. It opens a new chat whose first message names the asset and its vault (as quoted data) and tells the agent to wait for the user's request; the user's message shows with an "About nas-01 in Personal" label. The chat that showed keeps running. The new chat can reach only the vault the entry is in; "Can reach" in the chat's top bar widens it
- Each chat runs one process of the user's own Claude Code for its whole life, started through the Agent SDK with no user settings, no built-in tools, the user's claude.ai connectors off and a strict MCP config, so the agent's only tools are Conduit's own MCP server. That server gets a Conduit session token, so the chat's calls count as Conduit-started, not as an external agent's
- Every chat gets its own empty working folder under the data folder; the agent's instructions are Conduit's own
- **Approval mode per chat**, shown and changed from its pill in the message box (a shield icon and the mode; it opens a menu of the three modes, each with a one-line hint and a tick on the current one, opens with Enter, Space or Down, moves with the arrows, closes with Escape, and stays off once the chat has ended): **Ask** (every action asks, even looking), **Ask for changes** (looking is free, changing asks) or **Full auto** (acts freely). Always-ask actions (deleting an entry, revealing a secret, typing a secret where the agent could read it, reading or copying from a page a secret was typed into) ask in every mode, Full auto included, with Allow once or Deny only. A new chat starts in the mode used last, Full auto included; before any chat picked one, Ask for changes. Full auto shows in the warning colour, and on a new chat a line under the header says "Actions run without asking. Always-ask actions still ask." Changing the mode never answers a question already waiting; it decides the calls after it. The mode is saved with the chat
- A chat's tool call (Claude or Codex) that its mode asks about shows as a card in the chat. The card names the action in plain words, the asset, the vault, what the agent would do and which mode asked, and offers Allow once, **This asset** (tooltip: "Allow this kind of action on this asset for the rest of this chat") or Deny; Deny can carry a note a Claude chat's agent reads as its tool result. "This asset" is offered only when the call names an asset (an entry, or the entry a session was opened to); it allows that kind of action on that asset, in that vault, for the rest of that chat: allowing a change also allows looking, allowing a look allows only looking, and it never covers an always-ask action. A bar above the message box, "Waiting for your OK", jumps to the waiting card. The chat header says "Needs you" while a card waits. The question waits as long as it takes: nothing is approved or denied by time passing. Closing the chat, or its Claude process or Codex app-server stopping, takes the card down and runs nothing
- **Chat pane polish**: the header shows the chat's name (click to rename) and the message box wraps its controls in a narrow pane; the empty chat warns about a missing, too old or signed-out Claude Code or Codex before anything is typed (the sign-in of the chosen provider is read when the chat opens and again when a terminal chat closes; the warning offers Open a terminal to sign in and Check again), turns Send off with the reason, and offers example prompts; a failed reply or a stopped chat says one plain line with the provider's own text behind Details; approvals say Allow once and lead with Allow once (or Deny on an always-ask question) everywhere; the Waiting for your OK bar shows only while the card is out of view; scheduled chat rows show their next run on its own line and the dialog marks required fields; a search hit shows the words around the match; the chat list's More menu lists every action.
- A saved chat keeps its approval mode and each change of it, every "This asset" it allowed, and each of its questions: the tool, its input and the vault when it is asked, then Allow once, This asset or Deny with the note, or that it was taken down (the chat closed, its Claude process or Codex app-server ended, or the agent stopped waiting). Their text is scrubbed of secrets like the rest of the chat
- A chat's question is never shown in the approval dialog for external agents. Revealing a secret asks once, in the chat; typing a secret where the agent could read it, or reading or copying from a page a secret was typed into, still asks by the secret typing rule after the call was allowed
- The main process enforces the chat's mode and answers: a request from a chat's Conduit tools runs under the Allow once the user gave for that call (same chat, vault and asset), when the chat's mode lets its class run, or when a "This asset" answer in that chat covers it; anything else with the chat's session token asks in the chat first, and requests from a chat that ended are refused. The action log says whether the mode or an answer allowed it. The offered "always allow" rule is never kept, so nothing is written into the chat's folder
- "New chat" empties the pane and leaves the chat that showed running. A chat whose Claude process stopped takes no more messages
- **Vault reach**: by default a chat can reach every open vault, including vaults opened later. New chat has a "Can reach" list: "All open vaults" (with "Includes vaults you open later"), or untick it and tick only the vaults the chat may use. The message box shows the reach as a pill: "All open vaults" (its tooltip says it includes vaults you open later), or the names of the chosen vaults (a chosen vault that is not open now says so). Clicking the pill of a chat running here changes its reach from its next request. The main process holds the reach for every request the chat's session token sends, so a misbehaving agent cannot get round it: naming a vault outside the reach is refused with `VAULT_OUT_OF_REACH`, a request that names no vault acts in the one vault in reach, lists and searches read only the vaults in reach and name the open vaults left out in `skipped_vaults` (reason `outside_chat_reach`), and the chat's questions name only those vaults. A session opened from a vault taken out of the reach stays open, but the chat can no longer act in it or see it in its session list. The reach is saved with the chat (a `vault_reach` event) and holds again when a saved chat continues. Claude and Codex chats are limited the same way
- **Account footer**: Settings (Home is a pinned tab, so it has no button here), then the signed-in email (opens Settings, Account) with Sign Out, sit at the bottom of the Chats pane, under the Scheduled row, and at the bottom of the single rail under both its Chats and Vaults views. The Vaults panel footer keeps the item count, the Knowledge button and the sync buttons. With the Chats pane hidden the account footer moves to the bottom of the Vaults pane; with both hidden, show a pane or use Cmd+, for Settings. Sign Out asks "Sign out of Conduit?" from here, and from File > Sign Out, with the same question
- **Chat list** (the Chats pane, or the Chats side of the rail on a narrow window): New chat, a search box, and every saved chat of the signed-in account plus the terminal chats running now (marked by a terminal icon). Groups: **Working now** (chats that need the user, are running or are paused; a terminal chat while its program had input and then input or output in the last 2 minutes, the same rule the tray and the phone use; at its prompt it sits under Today), **Pinned**, **Today**, **Yesterday** and **Earlier** by last activity, newest first; archived chats sit under an **Archived** button at the bottom with their count. A chat opens into the Chat tab with a click. Several chats run at once: the one out of sight keeps its process and its words, and its reply keeps streaming; a running chat shows a spinner in its row; a terminal chat turns its spinner only while its program prints on its own (not a keystroke's echo) in the last 3 seconds, and shows its time otherwise. Hovering a row shows Pin, Archive and More (Rename, Delete) over the right end of the title, which fades into the row's hover or selected color instead of ending at a hard edge; a terminal chat's row only ends it
- **Needs you**: a second tab on the chat list, next to All chats, with the count of questions waiting on the user. It lists every waiting question, oldest first, from Conduit's chats and from external agents and terminal chats (an external agent's name marked "(self-declared)"), each with the action and its vault. A normal question can be answered there with Allow once or Deny (no note), or opened in its chat. An always-ask question (revealing a secret, deleting an entry, typing a secret where the agent could read it) offers only "Open to answer", which brings its chat forward. A chat that waits on the user shows "Needs you" at the top of Working now. The first answer wins between the chat's card, the Needs you tab, a notice and the external agent dialog; the others let the question go With the Chats pane hidden the count stays visible: a small bubble on the Show chats button at the top left of the tab strip, and on the Chats half of the single rail when it shows Vaults. The Dock icon, the taskbar button and the View menu item show it too, and the Needs You item (Cmd+Shift+U) opens the list
- **In-app notice** when a chat's agent starts waiting on the user while that chat is not on screen (another chat, another tab, or a session in front): a toast "<chat> needs you" naming the action, with Allow once, Deny and Open chat, or only "Open to answer" for an always-ask question. It stays until the question is answered anywhere. A question from an external agent or a terminal chat has no notice, since it pops up over the window
- **Chat names**: right after a new chat's first message goes out, a small model names the chat in the background, the way the Claude and ChatGPT apps name a conversation; the chat's own reply never waits for it. A Claude chat asks Claude Code once on its Haiku alias (`claude -p`); a Codex chat asks Codex once, on a `codex app-server` of its own with one ephemeral thread, on the first small model Codex lists (`CODEX_NAMING_MODELS`, gpt-6-luna today, at low effort), else on the chat's own model. Both run on the user's own program and plan, as the chat finds it, in an empty folder of the data folder, for 30 seconds at most, with no MCP server and nothing saved as a session or in the program's history: Claude Code with no tools, no settings sources and no claude.ai connectors; Codex under a permission profile that denies every path (nothing on disk can be read or written), asking for no approvals, with the user's own MCP servers off by name and the same tool and add-on switches off as a Codex chat (shell, file, web, image, memory, sub-agent and goal tools; hooks, plugins and apps). Every message a naming run makes is read as it comes (Claude Code's `stream-json`, Codex's raw model items): a naming run that tries to use a tool of any kind is stopped at once, its process killed and any reply dropped, and the chat keeps its first-message title. The text sent is the chat's first message as saved (scrubbed of the open vaults' secrets, secret chips never expanded); a message that could not be checked is not sent. The reply is read as untrusted text: its first line, without quotes, markdown or a "Title:" label, no closing punctuation, at most 60 characters cut on a word, scrubbed as a typed name is; an empty or refusing reply is dropped. The name replaces the first-message title in the chat list, the chat's header, search, the tray and a paired phone's list; the old title fades and the new one comes in word by word, left to right, in under half a second (it swaps at once with reduced motion, on a rename and when the list first loads). Until the name comes, and whenever naming fails, the chat keeps its first-message title (the message's first line, cut on a word at 80 characters with "…", as every title and chat name cut short is); a failure is only logged. A chat is named once, and the name is kept encrypted beside the chat; a name the user gives before it comes wins and the made name is dropped; the user's own name always comes first, and clearing it goes back to the made one. Runs of scheduled chats, chats continued after a restart and terminal chats are not named. A chat has one name everywhere: every place that names it outside its row (the asker of its questions and their notifications, the tray's Needs you and Working now, a session's opener and its tab mark, lock warnings, reply notifications, the questions a paired phone lists) reads its name at that moment (`chatTitleNow` in the main process, `chatTitleOf` in the window), so a made name or a rename shows there too. The agent activity log keeps the name each record was written with, and shows the chat's current name while the chat exists, the recorded one once it is deleted. Settings, Chats and agents, **Name chats automatically** (on by default) turns it off. The rules are in `electron/services/chats/chat-namer.ts`, the commands in `chat-naming-commands.ts`, the title rules in `chat-title.ts`
- Archiving a chat moves it to Archived and stops it if it runs (Undo in the toast). Rename gives a chat a name of up to 80 characters (empty goes back to the name made from its first message, else the message itself); the name is scrubbed of the open vaults' secrets and saved encrypted beside the chat. Pinning, archiving and renaming are not activity: the chat keeps its place in time. Delete asks first, stops the chat, and removes its saved file and its empty working folder; Claude Code and Codex keep their own copy of the conversation in their own history, which Conduit leaves alone
- Search finds chats by their name or any word the user or the agent wrote (not tool output), across every chat of the account including archived ones. The words are decrypted once into memory in the main process and read again only for a chat that changed, so typing searches memory (measured with 500 chats, 69 MB saved: first search 0.18 s, each later keystroke about 5 ms; listing again reads only changed files)
- Settings, Chats and agents, "Delete old chats": Never (default), or after 30 days, 90 days, 6 months or 1 year without activity. It runs when the chat list loads, for the signed-in account's chats only; pinned chats and chats running now are kept
- **Thinking inline**: when the agent thinks, a Thinking row shows in the reply at the point it happened, for Claude and Codex, the same place the phone shows it. It is folded by default; when the provider shared the thinking text (Claude Code when it shows thinking in full, Codex's reasoning summary) the row opens to it, read as Markdown. A row whose provider shared no text is the label alone, and only while that thinking goes on: a finished reply keeps no empty Thinking line. Thinking text is saved with the chat, scrubbed of secrets as reply text is, so a saved chat shows the same rows after a restart
- **Session cards**: a session the agent opens shows as a card in the chat, right after the tool call that opened it. The card shows a small live picture (the terminal's screen, the remote desktop, or the page), the session's kind and vault, and who drives it. Pictures refresh on one shared timer, only for cards in view and only while the window shows. A session that ends shows as closed
- **The window stays where you are when an agent opens a session**: a session an external agent opens (SSH, RDP, VNC or a local shell) gets a tab in the strip, behind the open one, and a place in the External agents group of the Chats list; a session a chat's agent opens becomes a sub-tab of the Chat tab (see "A chat's sessions sit under the chat"). Either way the open tab never changes: a chat stays showing, and so does the session you are working in. Sessions you open yourself, from the vault tree, Quick Connect or a new terminal, still open at once
- **A chat's sessions sit under the chat**: while a chat that opened sessions is showing, the Chat tab splits: the chat on the left, its sessions on the right as small sub-tabs over a session area (drag the line between them; the split is kept). Pick a sub-tab to see that session, close it with its x, or Pop out to give it a tab of its own; "Back to chat" on that tab's bar, or Move Back to Chat on its right-click menu, puts it back as a sub-tab. Auto-type types into the session you are looking at, a sub-tab included. Only the chat that opened them shows them; picking another chat shows that chat's sessions, and a new chat fills the tab. Switching chats ends nothing: sessions keep their normal idle timing. Under 760px wide the chat and its sessions take turns, with "Chat" as the first sub-tab, and a new session never moves you off the chat. An agent's web page shows as a sub-tab too. The session card has no "Open in tab" button, since the session is already a sub-tab and listed under the chat; "Take over" shows the session's sub-tab beside the chat, and clicking the card's live picture shows it again if its sub-tab was closed or is not showing. A session that comes into view never takes the keyboard from a text field you are typing in
- **Take over and Hand back**: while an agent drives a session it opened, you only watch: your keys, clicks and paste do nothing, in its tab and from autotype. The main process refuses that input for terminals and SSH, RDP, VNC and web pages, and stops keys and clicks before a web page sees them (scrolling a page still scrolls it, and a page in the Windows WebView2 engine is not held). Take over on a card always opens the session in a full tab beside the chat and gives you the keyboard; the same button sits in a bar at the top of the tab, which says who is driving. After Take over every agent's acting call on that session (typing, clicking, navigating, closing) is refused with `SESSION_TAKEN_OVER` until you press Hand back; reading it stays allowed. While an agent drives a terminal, Conduit itself answers the program's questions to the terminal (such as the cursor position)
- **Rewind** (Claude and Codex chats): a rewind button on each of your own messages. A confirm step says what goes back (the conversation: the agent forgets everything after that point) and lists what stays done: every call after that point that may have changed something on a server, desktop, website or vault (reads, calls you denied and calls that never ran are left out; a call cut short says it may not have finished), and that sessions stay open. An unticked box, "Also close the sessions opened after this point", closes only the sessions the agent opened after that point that are still open and not taken over. Rewind undoes nothing anywhere; it only changes what the agent remembers
- After a rewind your old text is back in the box, and a marker in the chat says when it happened and how many of your messages it hides. "Show hidden part" shows them read only, and "Switch back to this version" makes the agent remember that part again, hiding what followed the marker instead. Every hidden part is kept, not just the last, and is saved with the chat (marker lines are added to the chat's file, never rewritten). Sessions opened in a hidden part stay live and stay in the Open sessions list; the marker lists those still open, each with "Close" (to show one, click it under its chat in the Chats list)
- Under the hood a rewind forks Claude Code's saved session up to the message before (`forkSession`), so the original stays whole, and the next message starts a process on the fork; switching back resumes the line it hid. Rewinding to before the first message starts a new session, and a first message's context is told again. A saved chat that no longer runs shows its hidden parts but cannot switch versions
- In a Codex chat a rewind forks the Codex thread at the turn before the message (`thread/fork`, with Conduit's full chat settings sent again and Codex's answer checked), and counts only once the original thread still holds its latest turn; switching back resumes the thread the hidden part kept, never its destructive revert. Rewinding to before the first message starts a new thread with the next message. The chat saves which thread each version is on, so after a restart and Continue a Codex chat can still rewind messages from before the restart and switch back to its hidden parts. Conduit never deletes a Codex thread: forks stay in your own Codex history, like every Conduit chat
- **Sessions belong to one chat**: a session a chat's agent opens is recorded as that chat's. No other chat and no external agent can type, click, navigate or close in it (refused with `SESSION_OF_ANOTHER_CHAT`, naming the chat); reading it stays allowed. Two chats that need the same asset each open their own session; for an RDP or VNC asset, which takes one connection at a time, the second chat is told to wait and say so. A chat's sessions close 30 minutes after its agent is done when nobody touches them (the card says "Closes 30 min after the agent is done"); the agent working again, your input and Hand back start the wait again, and a session you took over stays open. Archiving or deleting a chat that has open sessions asks first: they close, or stay open as manual sessions. A session you took over becomes a manual session when its chat is archived or deleted
- Quit closes every chat's process, after asking when chats are running
- Chats are saved on this computer as they go, one file per chat in the data folder (`chats/saved/`), each line encrypted (AES-256-GCM) with a random key that the OS secure store seals (Keychain, DPAPI, or the Linux keyring through the async safeStorage calls). Opening them needs no password. Lines are only added, and a line cut short by a crash is skipped when the chat is read. When no saved chat opens under the key, the saved chats count as unreadable and are kept as they are until the user starts over. A reply's streamed text is saved whole once the reply moves on (a tool call, the end of the turn, or a quit), so a crash loses only the reply text streaming at that moment. Chats are never synced or sent to the backend
- Before saving, every text in a chat event (messages and the label of what a first message carried, whole replies, tool calls and results, the model and its choices) has the secret values of the open vaults replaced, as agent output is, and inline `!!secret!!` values masked; an event that cannot be checked is saved with its text withheld. The chat on screen is not changed. Scrubbing catches exact values only: a password the user types that is not in an open vault is saved as typed
- After a restart the Chat tab shows the newest saved chat of the signed-in account (local-mode chats in local mode only), ended; a turn cut short by the quit shows as it stood. Its session cards show as closed: the sessions ended with the app, and session ids are never reused, so a card never shows a later session. Each account on the computer sees only the chats it started. A chat started about an asset is saved as a new chat (its first message keeps its label, not the asset text told to the agent). Opening the Chat tab for a new chat about an asset keeps that new chat rather than showing the saved one
- A Codex chat saves its Codex thread id and model with it (as a `conversation` event; not secret). After a restart, or once Codex stopped under a running chat, the chat shows Continue under its words: Continue resumes the same thread on the shared app-server with `excludeTurns: true` and the full chat settings sent again, then the box takes messages and every new turn is saved in the same chat file. The words shown come from Conduit's own saved chat, never from Codex's history files. When Codex's answer shows a setting it did not take, or Codex no longer has the thread, the chat stays ended and says why in plain words
- A Claude chat saves its Claude Code session id the same way, as soon as Claude names it, and Continue starts Claude Code on that session at once (a plain resume with the chat's usual options, never a cut of the session in place), so a refusal shows before you type. Its hidden parts come back too, so it can switch back to them
- **Paused chats** (restart recovery): a chat that was running a reply or waiting on a question when Conduit quit or crashed comes back paused. It sits in Working now in the chat list as Paused, its header says Paused, and a note says what closed (the sessions it had open, by name when known), the approval that was waiting and that it will be asked again, and that nothing restarts by itself. Nothing carries on until you press Continue, or type a message, which goes along with the Continue to change the plan. What the chats say as Conduit quits is not saved, so a quit and a crash read back the same
- **Cut-off tool calls**: a tool call whose result never came, because its reply ended, the chat was closed, its provider process stopped, Conduit quit or crashed, or the chat was rewound past it, shows "Did not finish" with a stop icon instead of spinning, in open, saved, paused and ended chats and in hidden parts. A call keeps spinning only while its reply is still running. Nothing saved changes; this is how the chat reads its record
- Continue asks each waiting question again from Conduit's own saved record (neither Claude Code nor Codex asks it again), described afresh and decided by the chat's mode as it is now, in the same approval card and queue as any question; a call the mode now lets run is not asked, and one that cannot run now (no vault open, refused) is not asked either. Once you answer, the agent is told that Conduit restarted, that every session it had open closed, and your answer, then carries on; your message shows as "Continue" (or your own words) labelled "Conduit told the agent it restarted". When the agent calls the same tool again with the same input under a new call id, your answer covers that one call, so you are not asked twice; it covers nothing else and lapses when the reply ends
- **Locking a vault that chats are using**: a chat uses a vault when it owns an open session opened from it, or when it is running (or waiting on a question) and has acted in that vault or waits on a question about it. A chat that can reach every open vault but never used the locked one keeps running. Locking one vault from the Vaults panel or the vault menu first warns, names each chat using it and the sessions it has open there, and offers "Lock and pause N chats" or Cancel. The same warning names the vault's articles with unsaved changes, which the lock drops ("Lock and discard changes" when no chat uses it). File > Lock All Vaults (Cmd+Shift+L) warns in the same way once for every open vault, naming each chat that uses any of them a single time. Going ahead, and every lock you did not start (idle lock, screen lock, close to tray, sign-out), pauses those chats before their sessions close: the chat stops, its waiting questions are taken down, the sessions in that vault close, and the chat says "Paused because <vault> is locked" with Unlock. Once the vault is open again, Continue (or a typed message) tells the agent the vault was locked, which of its sessions closed and that the vault is open again. A chat idle long enough that its provider stopped pauses the same way, also while its next message is opening it again: it never opens on the locked vault, and that message says why. On Free, when another device takes the vault, the chats using it pause the same way and their sessions stay up. A paused chat stays paused across a restart
- An idle chat's provider stops after 10 minutes with no reply running (a Claude chat's own Claude Code process; a Codex chat lets go of its thread, so the shared app-server stops once every Codex chat is idle). The chat stays open and the next message starts it again on the same conversation; changing a Claude chat's model still works meanwhile. When the provider cannot start it again (for example Codex is signed out), the message or change says why and the chat stays open, on the computer and the phone, so the next try starts it once the cause is fixed. It keeps the vaults it can reach and the asset it is about while idle
- When the computer has no usable secure storage, or it gave Conduit no key at this start (a refused or cancelled keychain or keyring prompt), chats are kept until Conduit quits and the Chat tab says so; chats saved earlier are left as they are and come back at a start that gets the key. When saved chats can't be read (their key is gone, or can't be opened though the secure storage works), they are kept as they are, new chats are kept until quit, and "Delete saved chats and start over" (after a confirmation) deletes them and saves again. Damaged saved chats are counted and never shown
- **Screenshots in chats**: a picture a tool returns (an RDP, VNC or web screenshot) shows under its tool call, from Claude and Codex chats alike. It is saved with the chat, only on this computer, each in its own file beside the chat file, encrypted with the chat's key and bound to its chat. Screenshots 30 days old are dropped (when the chats open, and hourly while the app runs) and the chat shows "Screenshot removed after 30 days" in their place; the chat text stays. Deleting a chat deletes its screenshots. Scrubbing cannot read a picture, so a screenshot can show anything that was on screen, including secrets: the chat says so once, the first time a screenshot appears (until "Got it"). Settings, Chats and agents says Conduit keeps its copy encrypted for 30 days beside "Delete screenshots now", which (after a confirmation) deletes Conduit's copy of every screenshot of the signed-in account's chats and keeps the chats. A screenshot is a tool result the agent reads, so Claude Code and Codex also keep it in their own chat history on this computer (Claude Code's session files, Codex's saved threads), as they keep the rest of the conversation; the 30-day drop, "Delete screenshots now" and deleting a chat leave that history alone, and the setting and its confirmation say so. Session card pictures are live and never saved

### Memory
- A **memory** is one short line about the user and how they work ("I like short answers"), kept in a vault and given to every Conduit chat when it starts. The agent saves memories on its own with `memory_save` when the user says or clearly shows something lasting (preferences, facts about them or their setup, habits, rules, lessons from a fix); "remember that..." and "forget that..." work in any chat. One-time tasks, guesses and facts about one machine are not memories: a machine's facts go to its knowledge base
- Each change shows a note in the chat: "Memory saved", "Memory changed" or "Memory forgotten", with the text, the vault and **Undo**. Undo deletes a new memory, gives an edited one its previous text back, and makes a forgotten one again as it was (who saved it, who changed it last and when, and whether it was kept); it refuses when the memory changed since, when a forgotten memory's secret went with it, and in a team vault the user can only read. Undo works after a restart, also in a chat that ended. Notes show a plaintext secret span only as [SECRET_n]
- A chat gets its memories at the top of its first message, before any asset or scheduled context, as background the agent never acts on by itself; the user sees "1 memory loaded" above that message. A chat carried on after a restart does not get them again; a rewind to before the first message loads them again. Memories from a locked vault, or one that cannot be read, are left out with a line saying so, and a chat always starts
- **Where a memory lands**: a memory about the user goes to the **memory home**, always a personal vault and never a team vault: the first personal vault that opens at start, else the personal vault opened last. A memory about a vault goes to that vault, which must be open and in the chat's reach; when the chat reaches several and the agent names none, the save is refused with the vaults it reaches listed, so the agent asks once. A save to a locked vault, a vault outside the chat's reach or a locked memory home is refused with the vault named. An agent's save meant for a team vault goes there only when the user is an editor or admin of that vault and the team's switch has been read and is on; otherwise it is kept in the memory home, as a memory about the user that names the team vault, and the agent is told why and to say the team did not get it
- **What a chat loads**: the memories of every open vault in its reach, grouped by vault, plus the memory home's "about you" memories even when the home is outside the chosen vaults; it never reads another vault. A locked vault in reach, a chosen vault that is closed and a locked memory home are counted in the block's "Memories from N locked vaults aren't loaded." line; the user sees "N locked vaults skipped" on the loaded line, which reads as one status line ("3 memories loaded. 1 locked vault skipped"). A vault that cannot be read at all is skipped with its own part: "N vaults couldn't be read". An agent can edit, forget or tidy only memories its chat may load, an edit keeps what a memory is about, and a forget or tidy that hits one memory it cannot open changes nothing. On a conflict, the memory from the vault the work belongs to wins for that work and style preferences apply everywhere else
- A memory is a hidden document named "Memory" whose text and every revision are sealed with a key made from the vault's key (the personal vault's key, or a team vault's encryption key) and bound to that one memory, so the vault file and the server never hold it in plain text and no other value of the vault opens as a memory. The device that changes the master password seals its memories again; every device opens text sealed under an older key through the vault's key ring, and a memory no key opens is left out and counted, never deleted. It syncs like any entry, and two devices that change one memory at once settle it by themselves. It stays out of every list, count and search, also in apps that predate memory, and the window never receives it as an entry; entry and document tools refuse a memory's id
- No secrets in memories: a `!!value!!` becomes a vault secret nested under the memory, a saved password written in plain text is refused, and a ref to an entry in another vault is refused. Deleting a memory deletes its secrets. A saved password of the vault that still sits in a memory's text (written by another app) reaches a chat and `memory_list` only as the entry's name or ref
- Codex chats and scheduled runs use memory the same way. A Codex chat gets the memory block at the top of its first message and saves, forgets and lists with the same tools, notes and Undo; Codex asks Conduit about each memory call through the one tool class map, so they ask only in Ask. A scheduled run loads the memories there are when it starts, from the vaults in its scheduled chat's reach, not when the scheduled chat was made; a memory saved or forgotten between two runs shows in the next. A locked vault in a run's reach is left out with the locked vaults line, and a memory the run's agent saves shows as a note in the run's chat
- **Team memories**: a memory in a team vault belongs to the team. It loads into the chats of every member whose chat reaches the vault, viewers included, and shows who saved it and when ("Saved by Chris's agent, Dec 12"): the account's name is kept with memories in team vaults only, inside the vault's sealed data. Vault editors and admins, and their agents, add and change team memories; the server refuses a viewer's write. An agent cannot forget or tidy a team memory it may not save there. Each agent change to a team memory goes to the team audit log as an agent change to an entry named "Memory", with the agent, the tool and the approval, never with the memory's text
- **Agents can save team memories** (Settings, Team, next to Agent trust): a team admin's switch, on for every team. Off, team memories still load and people still add and change them, but an agent's save goes to its user's memory home with a message. Only a team admin changes it, through the server (a direct row update is refused); members see it read only, and each change goes to the team audit log. The app reads it with agent trust: when a team vault opens, when Settings, Team opens, and every 5 minutes while a team vault is open; until it has been read, agent saves to that team's vaults go home
- **To review**: a team memory an agent saves or changes waits for a person to keep it (the knowledge base's unseen agent edit rule). A new one is loaded into no chat; for a changed one, chats load its last kept text until a person keeps the change. A memory a person adds or edits, and every personal memory, never waits. The saving chat's note says "Waiting for review" and offers **Keep** and **Undo**; Keep marks it kept for the whole team and counts as a use, and the note then says "Kept". Settings, Memory has a To review list for the vault's editors and admins (viewers do not see it): each row shows the memory, who saved it, and for a change the kept text chats still use, with Keep and Delete (a new memory) or Keep and Undo (a change, which brings back the last kept text). The agent's `memory_save` answers `waiting_for_review` and `memory_list` marks each memory with `waiting_for_review`
- **Load cap**: a chat loads at most about 4,000 characters of memory (counted in characters, not bytes), most used first, then newest change, across every vault it reaches. The memories past the cap are left out; the memory block ends with "4 more memories were left out; memory_list finds them." and the user's loaded line ends with "4 more left out". Neither shows when nothing was left out
- **Uses** are counted on this computer only, in a file beside the saved chats that holds memory ids, a count and the time of the last use, never text, and are never written into a vault. A save or a repeat save of the same memory, an edit and a memory found by a `memory_list` lookup with a query each count once per event; a `memory_list` with no query counts nothing, so listing never resets a stale mark. A memory saved on another device starts with no uses here. Merged memories pass their uses to the one that stays; a forgotten memory loses its uses. A file that cannot be read or written costs only the order
- `memory_list` lists memories most used first and marks each as `loaded` (a chat that starts now loads it) or left out, and as `stale` when it had no use and no change for 180 days
- **Tidy**: the agent calls `memory_tidy` to merge repeats and drop stale or wrong memories in one call. The chat shows one "Memories tidied" note that lists each merge and each drop, with one **Undo** that brings every memory back (or none, when one of them changed since or its vault is locked). A merge stays inside one vault, joins only memories about the same thing (all about the user, or all about the vault), writes the new text into the first id and forgets the others, which hand their uses to it. A tidy that would break a rule changes nothing: a merge across vaults, a text over 300 characters or holding a saved secret, an id that is no memory, an id named twice, a memory that owns a vault secret (it would be deleted with it, and Undo could not bring it back), and a team memory the agent may not change
- Memory works only in Conduit's own chats: external agents and terminal chats get "Memory works in Conduit chats only."
- **Settings, Memory** lists every open vault with its memories, each with its text, who saved it and when ("Saved by Claude, Dec 12"); a locked vault is listed with **Unlock** and none of its memories are read. A memory can be edited (a new revision by the user, so the agent's text stays in its history), deleted (its secrets go with it, after a confirm) or moved to another vault the user can write: the text is sealed again with the target vault's key, its secrets move with it under new ids, its refs are rewritten, who saved it and when stay as they were, and the memory has a new history. A memory that points at another entry of its vault cannot move. A team viewer sees team memories read only; a vault whose role cannot be read counts as read only. A memory about the user keeps "About you" only when it lands in the memory home. The page gets opened text from the main process, never a sealed value or a key
- Each vault whose kept memories (those not waiting for review) total more than 4,000 characters, the most a chat loads, shows a warning. Memories no key of the vault opens are counted, never listed or deleted
- The **memory home** is picked on this page among the open personal vaults (never a team vault) and kept per computer; "Automatic" goes back to the startup-vault rule. **Use memory** is a per-computer switch, on by default: off, no chat on this computer loads memories (nothing is read or added to the first message), every memory tool answers "Memory is off in this chat.", and the memories are kept. Both survive a restart and are changed only by their own channels, never by a saved settings screen
- **No personal vault** (for example a Teams account with only a team vault): there is no memory home. The first time the agent saves a memory about the user in a chat, or an agent's save meant for a team vault has to go home, the chat shows a card, "Keep memories about you in a small personal vault?", with **Create** and **Not now**. Create opens the usual new vault flow with the file named "My memories" (that is the vault's name) and its master password form; once the vault exists it becomes the memory home and the saves the card held land in it, each with its "Memory saved" note and Undo. Not now stops the card for the rest of that chat, kept with the saved chat, so a restart does not ask again. Until then the save is refused with a result that tells the agent to say once in that chat that it can't keep memories about the user, and, while a card waits, that the memory is saved if the user agrees. A memory about the user never goes to a team vault; a save about a team vault the user may change works as before. A user whose memory home exists but is locked is not asked: the save is refused with the vault named
- **Don't use memory**: a new chat has this choice in its message box, off by default. A chat started with it loads no memories and shows no "memories loaded" line; its first message carries only the line that memory is off in this chat; every memory tool is refused with "Memory is off in this chat." (before anything is asked or saved); and its header shows a "Memory off" tag. While "Use memory" is off in Settings, Memory, every chat is a chat with memory off: its first message carries the same line and every chat shows the tag, with a tooltip that says where to turn memory back on. The choice is fixed for the chat, saved with it (a `memory_off` event) and kept after a restart and a rewind. A scheduled chat's setup has the same checkbox and each run follows it; an agent that changes a scheduled chat keeps the choice, and a chat started from a paired phone uses memory unless the phone picks Don't use memory (`memoryOff`). Claude Code's and Codex's own memory stays off in every Conduit chat (Claude chats run with no settings sources and no built-in tools; Codex chats run with `features.memories` off)

### Scheduled Chats
- A **scheduled chat** runs by itself on a timer: every day at a time, every week on a day at a time, every month on a day at a time (day 29, 30 or 31 runs on a shorter month's last day), or every 1 to 24 hours counted from when it was saved. Times are this computer's local time; a time the spring clock change skips runs an hour later on the clock, and a time the autumn change repeats runs once
- The **Scheduled** button at the foot of the chat list (with its count) opens the Scheduled view: it slides up over the chat list and takes the whole pane under the header (no slide with reduced motion), and the Scheduled button shows as selected while it is open. The chevron at its top, Escape or the Scheduled button again close it, and the chat list is back as it was (its scroll, search text and tab). Focus moves into the view as it opens and back to the Scheduled button as it closes. Each scheduled chat shows its name, when it runs, the model its runs start on with the effort when it is not the provider's default ("Opus · High", in the model button's words), its next run ("Paused", or what a due run waits for), an on/off switch (off pauses it, on resumes it) and how its last run went: Done, Failed (its last reply ended in an error), Working, Needs you or Paused, with when it started. A click on a scheduled chat shows its runs, newest first, five at a time with "Show all N runs"; each says when it started, how it went and "Ran late" when it did, and opens its chat (archived runs included) while the view stays open. A lone scheduled chat shows its runs from the start. New scheduled chat (at the top, or in the middle of the empty view) and Change in a scheduled chat's More menu open its setup: name, instructions (the first message of each run), when it repeats, Claude or Codex, its own approval mode, the vaults it can reach and "Don't use memory". Each scheduled chat has Run now, always shown (starts a run at once and opens it once it has started, paused or not, leaving the next run time as it was; when the program could not start, the reason shows instead of an empty chat) and More on hover (Change, Delete after a confirmation; the chats of its past runs stay). A run in the chat list says which scheduled chat it came from on a second line ("From <name>") while that scheduled chat exists. Creating and changing one in the app asks nothing. There is no cap on how many there are
- Each run is a normal chat: it shows in the chat list (a clock marks it as a scheduled run), keeps going with the window closed to the tray while its vaults are open, and its first message is labelled "Scheduled run of <name>". The agent is told the run started by itself and that the user may not be watching. A run uses the scheduled chat's own approval mode and reach; always-ask actions still ask in every mode
- A run that needs the user waits in Needs you, in Working now, in the tray and in a desktop notification, as long as it takes: nothing times out or answers for the user. While a run still works, the next run time waits for it and then starts once
- A run starts only for the signed-in Pro or Team account that made the scheduled chat, with the required vaults open. A chosen vault that is not open makes the run wait for it ("A run waits for Home to open"), and "All open vaults" waits for any vault to open. The app checks for due runs at each run time, at least once a minute, when a vault opens, when the account changes, when a chat stops working and when the computer wakes. A run time missed while waiting runs once when it can; missed times never pile up, and Resume skips the times it was paused for. A changed timing counts from the change
- **Missed runs catch up once**: when the computer slept, Conduit was off or a vault was still locked through one or more run times, the scheduled chat runs once, as soon as it can, for the newest run time it missed. A run that starts more than two minutes after its time shows "Ran late. This run was due <time>. Missed run times run once, not once each." at the top of its chat, and "Ran late" on its row in the chat list
- **Waiting for an unlock**: when a due run waits for a vault to be unlocked (for example after skipping the start unlock), the user is told once: a toast in the window ("<name> waits for an unlock", naming the vaults to unlock), and on macOS a desktop notification with Open Conduit while the window is closed or behind other apps. The notification goes away once the run starts or stops waiting
- **Pro and Team only**: scheduled runs start on the Pro and Team plans. Before a run starts (and on Run now) Conduit asks the server, which decides from the account's plan (a team member always runs). On Free, signed out or in local mode, scheduled chats can be set up and stay listed, but a due run waits: its row says "Runs on Pro and Team" and the Scheduled view shows "Scheduled chats run on Pro and Team. They are kept and run again on those plans." with a See plans link; Run now says so too. No unlock notice is raised for it. When a paid plan ends, runs stop and the scheduled chats are kept; on renewal each runs once, late, for the newest time it missed. When the server cannot be reached, the plan Conduit last read from it decides (a cached copy counts for 7 days). The only thing sent is the question itself: no chat, schedule or vault data
- Agents can list scheduled chats (`scheduled_chat_list`, a Look) and set one up, change, pause, resume or delete it (`scheduled_chat_create`, `scheduled_chat_update`, `scheduled_chat_delete`). Every one of those changes always asks the user with Allow once or Deny only, in every approval mode including Full auto, whether a chat Conduit runs, a terminal chat or an external agent sends it. The question shows the scheduled chat as it would be after the call: its name, what each run does, when it runs, its vaults, its approval mode (Full auto marked) and its agent with its model and effort, with the parts a change changes marked. The agent may name the model and the effort (`low` to `max`, a level the model takes, or null for the provider's default); a change that names no effort keeps the one set, in the app or by an agent, while the model still takes it. The agent names the vaults (`"all"`, or open vaults by id or name); a chat limited to some vaults can only give it those. A call that could not run (a vault that is not open, an unknown id, a setup that is not complete) is refused before anything is asked. There is no agent tool to start a run at once
- Scheduled chats are kept on this computer in the data folder (`chats/scheduled/`), encrypted (AES-256-GCM) with a random key the OS secure store seals, like saved chats. With no usable secure storage, or none that gave Conduit a key at this start, new ones are kept until Conduit quits, saved ones wait for a start that gets the key, and the Scheduled view says so. When the saved scheduled chats can't be read (their key is gone, or can't be opened though the secure storage works, or the file is damaged), the file is kept as it is and never written over, new ones are kept until quit, and "Delete and start over" (after a confirmation) deletes it and saves again. A saved scheduled chat this version can't read (one from a newer version) is kept as it is. They are never synced or sent to the backend

### Terminal Chats
- Any new chat can be started as a terminal chat instead ("Start in a terminal instead" in the empty Chat tab), and when a normal chat cannot start the Chat tab offers "Start a terminal chat instead". Only Claude and Codex are offered
- A running Claude chat that loses its sign-in says so in plain words with the sign-in command, and keeps the program's own text behind Details; a Claude Code that exits for the same reason says the same
- A terminal chat runs the user's own Claude Code or Codex in a terminal pane in the Chat tab: the install the install check found, by its full path, with the same hand-built environment as native chats, so a stray API key or token in Conduit's environment never reaches it. A missing or too old program shows the install check's message with Retry
- Terminal chats work with "Allow external agents" off, because Conduit starts them itself and gives each its own terminal chat token. They are still treated as external agents: every tool call goes through the external agent approval mode, its questions pop up over the window under the name "Claude terminal chat" or "Codex terminal chat", and turning the switch off does not deny them. The agent activity log names them as started by Conduit
- A strip under the header lists what a terminal chat lacks (no rewind, no session cards, approvals pop up over the window, history kept by the provider's own program) and the approval mode it runs under. "Open as a normal chat" ends the program and opens a new normal chat with the same provider
- Terminal chats are not saved by Conduit and cannot be rewound

### Phones as Remotes (pairing)
- Remote chats need Conduit 1.3 or later on iPhone or iPad, a Pro or Team account, and the computer running Conduit and online. Pairing is separate from syncing the vault file.
- Settings, Phone, **Pair your phone** shows a QR code that is good for five minutes. Conduit on the phone, signed in to the same account, scans it
- Both sides then show the same 6-digit code. The user confirms it on the phone and on the computer; "They differ" on either side stops the pairing and nothing is kept
- Each pairing makes fresh keys for that link alone (never the account's shared key). The computer keeps them sealed by the system key store, outside every vault, so the link works while vaults are locked. On a computer whose key store does not protect secrets, pairing is refused and the user is told why
- The pairing is recorded on the account (`pairings`), so a phone can later be removed from any signed-in device. A paired phone does not use a device slot
- Pairing is part of Pro and Team. On Free, **Settings > Phone** shows the plan requirement and a **See plans** link. **Pair your phone** is disabled. While Conduit's server has no pairing yet (it answers that it has no `pairing_start`) or no relay serves the link (a new link refused as unknown before it ever opened), the dialog says "Conduit's servers can't pair phones yet. Try again later." instead of blaming the connection. If the dialog is still reached (a plan that changed while the app was open), it says so in plain words with only Close; the same for a signed-out account or a key store that cannot keep secrets, which starting again cannot change. The link runs through the relay (`docs/RELAY.md`) with end-to-end encryption; the protocol and its test vectors are in `docs/PAIRING.md`
- While signed in, the computer keeps the link to each phone paired to that account open by itself, and comes back after the relay drops. Over it a paired phone lists the computer's chats (with what each is doing and the questions waiting), reads a chat a page at a time, watches it as it goes, sends a message (continuing a saved chat that is not open), and starts a new chat with its approval mode and the vaults it reaches (`docs/REMOTE_LINK.md`)
- The phone's list also shows each terminal chat running on the computer, greyed, with "Terminal chat. Opens only on <computer>.": the computer sends only its provider, title, start time and whether it works, and refuses every other request about it
- A phone goes through the same rules as the user at the computer: a new chat is checked as New chat checks it, and the agent's actions are asked about, refused or allowed by the chat's mode, the always-ask actions, the secret rule and the vault reach as usual. The phone sees chats as they are saved, scrubbed of secret values, never a password. It cannot take over a session or change a schedule over this link
- A paired phone picks a new chat's model and effort and changes a chat's model, effort, approval mode and vault reach with the same choices and rules as the chat's message box: the computer sends every model, effort and vault with their names (the phone keeps no list of its own), New chat starts on Settings, Chats and agents, New chats, a chat changes its model mid chat on either provider, a started chat keeps its provider (a phone that still asks to go on in the other provider is told to start a new chat), and a chat that no longer runs on the computer changes nothing. Each change goes through the desktop's own checks and shows in the chat everywhere
- A paired phone answers the questions agents ask: a normal question with one tap (Allow once, This asset in this chat where offered, or Deny with a note), an always-ask question only with a signature from a key the phone made in its Secure Enclave at pairing, which signs only after Face ID, Touch ID or the passcode; the computer checks the signature against the key it kept for that phone and that exact offer. A phone paired before these keys is asked to pair again to allow an always-ask question (its other answers still work). Each answer is bound to the question, the exact call and an offer that expires (10 minutes, 2 for always-ask); the computer checks all three and then answers through the same path as its own window, so the first answer from any screen or device wins and a late one is told "Already answered". A reveal allowed from the phone goes to the agent, never to the phone
- A paired phone rewinds a chat open on the computer to before one of the user's own messages, through the same rewind as the window: it is first shown the same confirm step (what goes back, what stays done, the sessions that stay open), the sessions stay open unless the phone asks to close them, and the part rewound past stays in the chat as a hidden part
- A paired phone sees a chat's pictures: a screenshot the agent took is fetched, from its encrypted file, only when the phone shows it (one dropped after 30 days shows as removed), and the cards of the sessions the chat owns show as pictures refreshed every 2 seconds only while the phone shows them (a remote desktop, VNC screen or page as a picture, a terminal's screen as text with secrets scrubbed). The computer keeps no copy for the phone, and never shows it a session the user opened, took over, or that another chat or an outside program owns
- A paired phone continues a chat with no new message (Continue), names, pins and archives a chat (deleting one is done only at the computer), switches back to a part a rewind hid, searches the account's chats with the words around each match, and answers a chat's memory notes (Undo, Keep) and the memory vault offer (Not now; creating the vault is done at the computer), each through the same function as the desktop's window and once per request. An Undo or Keep clicked in the window and on the phone at once runs once
- The computer writes the words a paired phone shows so the two apps cannot drift: the approval modes with their hints, New chat's examples, which provider cannot start yet and why (the start view's install check, run in the background at most once a minute, and its sign-in check on Check again), whether memory is on, each question's title and Why line, a chat's header state (Ready, Running, Needs you, Paused, Ended), its title and "Memory off" tag, and the paused banner's title and lines (`docs/REMOTE_LINK.md`, test vectors in `electron/services/remote/__vectors__/`). A scheduled run's row names its scheduled chat
- A paired phone sees the account's scheduled chats and their runs, pauses or resumes one, and starts a run now (refused on a plan without scheduled chats, or while a vault it reaches is locked, as at the computer). Creating, changing or deleting a scheduled chat is done only on the computer
- The phone's chat list matches the desktop's: a search box that searches the account's chats on the computer (the match in bold under the title), All chats and Needs you tabs, the same groups, each row with the provider's logo, the scheduled clock and "Ran late" before the title, what the chat is doing or when it was last active at the right, and "From <scheduled chat>" under it. Swipe right pins, swipe left archives (asking first for a chat at work, which archiving stops), and a long press offers Pin, Archive and Rename; deleting a chat stays at the computer. Archived chats fold away at the end of the list, and Scheduled is a row there that opens its own screen: each scheduled chat with its last run, Run now (which opens the run's chat), an on or paused switch, and its runs with their result (Done, Failed, Working, Needs you, Paused), five at first and "Show all N runs". On iPad the list is the sidebar and marks the open chat, a chat started in place included
- Each request from a phone is in Agent activity under the phone's name, marked "paired phone", and an answered question with its choice. An agent's call the phone answered names the phone as who answered, and says when the phone's key signed it (Face ID, Touch ID or the passcode)
- The computer tells its phones its state: when a vault trusted on it is locked (after a restart, until someone unlocks it there) it says it needs an unlock and which vaults, refuses a new chat from the phone until then, and tells open sessions as soon as a vault opens or locks. A phone paired to several computers asks each for a short summary (its state and every question waiting) to show one Needs you section across them. The relay tells a phone that joins while its computer is away when it last saw that computer, from memory only (`docs/REMOTE_LINK.md`, Host states)
- When the account's plan no longer includes pairing, the computer stops serving its phones too (it checks the plan at most once a minute, and the plan it last read when offline): every request is answered "plan needed" so the phone can show its plan sheet, and watches end. Pairings are kept and work again on renewal
- Settings, Phone (one page: the paired phones, then the App Store code for the phone app; links to the old Phone app and Paired phones ids open it) lists every phone paired to the account: those of this computer first, then "On your other computers" with the computer's name, each with when it was paired and when it was last used ("Last used within the hour", in hours, days, or the date; noted at most once an hour, never per message)
- **Remove** on any row, after a confirm, removes the phone from this computer or from another computer of the account. It loses access at once: the server ends the pairing and records when and from which device, the relay closes the phone's open link and refuses it from then on, and the host drops the link and its sealed keys. A host that was off when its phone was removed drops it before it ever opens the link again
- Pushes to a paired phone, through the server: "Your agent needs you" when a question starts waiting, "Your agent replied" when a turn ends after a message the phone sent, "Your agent is done" when a scheduled run's turn ends. Only these three texts are ever shown; a push names no host, chat or work, only ids. Once a question is answered anywhere its notification is replaced quietly (or taken away where the phone's build may filter). The phone picks which of the three it wants (Settings, Chat notifications). Press and hold on a question's notification fetches it afresh from its computer, through the relay with a credential for that one pairing (never the account's session), and shows it, or "Already answered". Under it a normal question offers Allow once, Deny and Open chat (the phone unlocks first for Once and Deny, and the app answers on its own link), an always-ask question only Open chat; a tap opens its chat (`docs/REMOTE_LINK.md`, Pushes to the phone). Each push also sets the phone's app icon count to how many questions wait at that computer (0 once an answer leaves none), so the count is right while the app is closed; a phone paired to several computers shows the sum again once the app opens
- A paired phone is pushed only while the user is away from the computer (idle three minutes or more, the screen locked, or the system asleep); at the computer, which already shows it, nothing buzzes the phone. A question that starts waiting while the user is there is pushed when they go away if it still waits (the screen lock counts on macOS and Windows; on Linux only idle time), and a push that did not go out, for example as the computer went to sleep, is sent again, only to the phones it missed, at the next wake with the user away, lock, sleep, or three idle minutes after the user was last at the computer, and while the user stays away also 1, 5, 15 and 60 minutes after the failure, never in a loop; a reply or done notice is skipped. The answer to a pushed question still clears the phone's notification, and any answer that changes how many questions wait corrects the phone's icon count. On the phone a push shows nothing only while a window of the Conduit app is fully active and its link to that push's computer is up and not refused for the plan; otherwise it shows as before
- On the phone, a chat works like the desktop's: with a hardware keyboard Return sends, Shift+Return types a new line and Esc stops a running reply; an open chat's header "..." menu holds Rename, Pin and Archive (Delete stays at the computer); a long press on a finished reply offers Copy reply; a failed send folds its technical part under Details as the desktop's message box does

### CLI Agent Terminals
- Launch: the user's own `claude` or `codex` as the install check finds it, run as a terminal chat (see Terminal Chats)
- Working directory: explicit cwd, then Settings default, then `{userData}/conduit[-dev]/agent/{engine}/`
- Configurable terminal font size
- Shift+Enter adds a new line to the agent's prompt and Enter sends it, with no `/terminal-setup` needed (the agent terminal sends ESC + Return, the Option+Enter keys Claude Code and Codex read as a new line)
- Links and file paths in an agent terminal open outside Conduit with one click: web links (`http`, `https`, `mailto`), both real OSC 8 links and plain text, open in the system browser, and absolute or `~/` paths (including `file://` links, `:line:col` suffixes and paths wrapped over two lines) are shown in Finder or Explorer, never opened or run. Network paths (`\\host\share`, `file://host/...`) are refused. When an OSC 8 link's text differs from where it goes, Conduit asks first and shows the real target. Relative paths and `/slash` commands stay plain text. The main window also never navigates away from the app: any other link or `window.open` goes to the system browser
- Cmd/Ctrl + and - and Cmd/Ctrl+0 zoom the whole app, in dev builds only (the zoom items live in the dev View menu); the agent terminal's own size is the Agent terminal font size setting (Settings, Chats and agents)
- MCP tool access: the agent connects to Conduit via the MCP server. Settings > Chats and agents includes an "MCP setup" row that shows the setup command for Claude Code and Codex
- Managed agent directories get a project MCP config pointing at the running build's socket: `.mcp.json` for both Claude Code and Codex, plus `.codex/config.toml` for Codex (Codex loads it once the folder is trusted, and it overrides any global `conduit` entry)

### Tier System
- `cli_agents_enabled`: kept on the server for older clients; the window no longer reads it (the "+" menu has no Agent Directory group)
- `mcp_enabled`: MCP tool access (all tiers, unlimited tool calls)
- `mcp_daily_quota`: retired. Every tier is `-1` (unlimited) so older clients that still read it stay uncapped
- `cloud_sync_enabled`: whole-file cloud backup (Pro + Team). The name is kept for older clients; it does not gate multi-device sync
- `vault_max_open_devices`: how many devices can have a personal vault open at once (Free = 1, Pro/Team = -1 unlimited). Team members get -1 server-side
- `personal_sync`: `on` or `paused`. Server kill switch for the personal sync engine; `paused` stops merging and publishing and keeps every edit on the device
- `shared_vaults`: multi-user shared vaults (Team only)
- The desktop requires the Team plan flag `coordinated_vault_admin` for team vault administration. The server also checks `team_vault_rotation` before rotating a key. Both remain off for the 1.0.0 rollout.
- `scheduled_chats_enabled`: scheduled chats run on a timer (Pro + Team; team members always). The desktop asks `scheduled_runs_allowed` before runs start, and a due run that waits keeps the answer for five minutes (Run now always asks); a refused run waits as "needs Pro or Team" and the scheduled chat is kept
- `pairing_enabled`: phones paired to a desktop reach it through the relay (Pro + Team; team members always). The relay checks it on every connect and again while a link is open, and the desktop asks `pairing_allowed` before it serves a phone; pairings are kept when a plan lapses and work again on renewal
- `is_team_member`: team membership flag (UI/team vault logic only)
- Cached tier capabilities for offline mode

### Tier Enforcement & Downgrade Handling
- Entry creation limit enforcement (frontend + backend defense-in-depth)
- Credentials excluded from entry limit (only connection types count)
- Downgrade detection: periodic profile refresh (5-min interval + window focus)
- Tier change notification toast on plan downgrades/upgrades with app relaunch button
- Locked entry UX: lock icon + dimmed styling for entries beyond tier limit
- Oldest entries (by created_at) remain accessible; newer entries get locked
- Locked entries: restricted context menu (See plans + delete only)
- Double-click on a locked entry shows a toast, "This entry is locked on your plan.", with a See plans action
- Active session cleanup: sessions on newly-locked entries auto-disconnect with notification
- Deleting entries frees up slots (locked entries become accessible)
- MCP gatekeeper: IPC socket server runs whenever `mcp_enabled` is true OR in local mode
  - Server starts/stops dynamically on auth state changes (sign in, sign out, tier change)
  - Socket file deleted on stop to prevent external connection attempts
  - Defense-in-depth: tier check on all IPC requests
- MCP tool calls are unlimited on every plan, including local mode (the old Free daily quota was removed)
- Personal vault device limit: on a downgrade to Free, extra devices with the vault open are displaced (soft lock) on their next heartbeat
- Team members: unlimited everything
- **30-day free trial**: CC-required trial for Pro and Team plans
  - One trial per user (Pro OR Team, not both); `has_used_trial` flag prevents re-trials
  - Team trials capped at 3 seats (checkout, seat adjustment, invite acceptance)
  - Sidebar: trial promotion card for eligible free users, countdown card for active trials
  - Auth screen: trial highlight banner above sign-in card
  - Settings Account tab: trial progress bar with days remaining and Subscribe Now CTA
  - Toast warnings at 7/3/1 days before trial ends
  - Trial conversion detection: success toast when trial converts to paid, warning when expired
  - Trial eligibility excludes team members and users already on Pro/Team tiers
  - App relaunch button on all plan change toasts for full state refresh
- **See plans link**: wherever a plan locks a feature on the desktop app, one quiet "See plans" link opens the plans page (`/pricing`) in the browser. It is the same words and look everywhere, in local mode too. No pop-ups, banners, badges or repeated prompts; nothing is added where a feature is off by the user's choice. Nothing changes on iOS
  - Shown at: the Scheduled chats group and the scheduled chat dialog, Settings > Backup (Cloud Backup), Settings > Phone, Settings > Sync and the iPhone and iPad tab (one device at a time on Free), a locked entry's context menu and its toast, the connection limit line under the entry tree, the entry limit toast, the Password History footer on Free, the take-over and soft-lock dialogs on a plan limit, the Team Vault In Use dialog, and the vault switcher's Team Vaults section for a non-team member
  - Code: `src/components/upgrade/SeePlansLink.tsx`, `src/lib/plans.ts` (`openPlans`, `seePlansToastAction`)

---

## MCP Server

Standalone MCP server process exposes Conduit tools to AI agents (Claude Code, etc.).

### Tool Categories
- **Terminal**: execute commands, read pane (continuous scrollback — pass `lines` for tail size), send keys, create local shell with optional `working_directory`
  - `terminal_execute` runs inside the app against the session's live output stream: multi-line scripts, heredocs, comments, quotes, `!`, tabs, and non-ASCII text are sent encoded (as a bracketed paste when the shell supports it, otherwise as short acknowledged lines), so the shell parses the whole command before running it. Works with POSIX shells (bash, zsh, sh/dash, ash, ksh) and PowerShell (`shell` param; auto-detected for local shells)
  - Returns the exit code plus plain-text output in its own MCP text block (ANSI stripped, `\r` progress lines resolved); output without a trailing newline completes normally; very long output keeps the first and last parts with an omitted-lines note
  - One command at a time per session: parallel calls get `SESSION_BUSY`; a timed-out command keeps the session busy until it finishes or Ctrl+C is sent; full-screen programs block execution with `SCREEN_BUSY`
  - The user's terminal shows the agent's real command as if typed, never the wrapper or markers
  - `terminal_read_pane` reads a headless mirror of the user's screen (wrapped lines joined, full-screen programs rendered, `alternate_screen` flag)
  - `terminal_send_keys` supports `\r`, `\n`, `\t`, `\e`, `\xHH` escapes and an optional `wait_ms` that returns the program's response (for prompts, REPLs, TUIs)
  - Older Conduit apps without these IPC requests fall back to the previous polling behavior
- **RDP**: screenshot (returns native + image dims atomically), click, type, send key (press/down/up), mouse move, drag, scroll, resize (RDPEDISP), get dimensions
- **VNC**: screenshot (returns native dims atomically), click, type, send key (press/down/up), mouse move, drag, scroll, get dimensions
- **Web**: screenshot (returns viewport + image dims atomically), read content, navigate (with `wait_until` = `load`/`domcontentloaded`/`networkidle`), click, type, send key (press/down/up), mouse move, drag, scroll, get dimensions, click element (CSS selector), fill input (CSS selector), get interactive elements, execute JavaScript. Agents open and navigate to web pages only: `website_navigate`, `website_create_tab` and a `WebSessionCreate` request on the socket take a full `http://` or `https://` address, anything else (a file, `javascript:`, `data:`, another app's link) is refused with `INVALID_ARGUMENT`. Tab lists and the connection list are scrubbed of vault secrets like page reads
- **Web Tab Management**: list tabs, create tab, close tab, switch tab, go back, go forward, reload — enables AI agents to manage multiple browser tabs per web session
- **Credentials**: list, create, read (returns refs, not values; `reveal: true` asks the user first), delete, generate SSH key pair (`ssh_key_generate` — generates ed25519/RSA/ECDSA, stores encrypted in vault, returns only the public key + fingerprint)
- **Connections**: list (active and saved), open (SSH/RDP/VNC by manual host/port/credential params; signing in with a stored credential or a secret ref asks the user first), open from vault entry (`connection_open_entry` — opens a saved ssh/rdp/vnc entry by its `entry_id`; resolves host, port, and credentials server-side from the entry, honoring stored RDP settings and SSH auth-method preference, so the agent never handles secrets), close (also drops cached coordinate scale factors so a reopen under the same id can't reuse stale scale)
- **Entry**: get metadata for any vault entry with optional notes, update entry notes, edit part of the notes (`entry_edit_notes`: exact find-and-replace edits, applied in order, all or nothing), list entries (filter by `entry_type` / `folder_id` / `tags`), search entries (case-insensitive substring on name and host)
- **Document**: read, create, and update markdown document entries
- **Knowledge base**: `kb_context` (what applies to an asset or folder), `kb_search`, `kb_read`, `kb_write` (create, rewrite or exact edits; saves at once for later review), `kb_log` (change log line), `kb_verify`, `kb_archive`, `kb_import_notes`, `kb_dismiss_migration`. `entry_info` adds a `knowledge` block with the articles that apply, a stale count and the notes-migration suggestion. The MCP server's instructions tell every agent to read knowledge first and write what it learns
- **Memory** (Conduit chats only, class Look): `memory_save` (one line about the user, kept in the memory home, or about one vault, named while the chat reaches several; `replaces` edits a memory; a save meant for a team vault answers `saved_to_home_instead`), `memory_forget`, `memory_list` (what the chat may load, most used first, marked loaded or left out and stale), `memory_tidy` (merge repeats and drop stale or wrong memories in one call, one note and one Undo). The tool descriptions and the server's instructions say what to save, that a machine's facts go to its knowledge base, and that memories hold no secrets. The knowledge base is for facts about assets and folders; memory is for the user and how they work
- **Secrets**: `secret_create` (prefer `generate`, so the value is made in Conduit), `secret_rotate` then `secret_commit` / `secret_discard` (stage a new value as `{{secret:<id>.pending}}`, keep the old one in password history), `secret_capture` (save a value shown in a terminal or web page straight into a secret), `secret_reveal` (asks the user)
- **Secrets in notes and documents**: reads of notes, documents and knowledge articles show each `!!secret!!` as a numbered `[SECRET_n]` token, so the agent never sees the value. Conduit does this itself before the text leaves the app, for every program that connects to it, and knowledge search neither matches nor quotes a secret. Writes put tokens back as the stored secrets, so an agent can reword a line or move a section and keep its password. Writes are refused when they hold the old `[REDACTED]` marker, a token that is not in the current text, or a token placed inside `!!` markers. Write results report `secrets_removed`
- **Scheduled chats**: `scheduled_chat_list` lists them; `scheduled_chat_create`, `scheduled_chat_update` and `scheduled_chat_delete` always ask the user, in every approval mode (see Scheduled Chats)
- **Sync conflicts**: `entry_info` and `credential_read` return `has_conflict: true` while the item has an unresolved multi-device sync conflict; the values returned are the provisional ones. MCP writes, imports and autofill-selector saves replace only the provisional value, so an open conflict stays open for the user
- **Naming the vault**: entry, credential, secret, SSH key and command tools, and `connection_open` with a stored credential or a ref, take `vault`: an open vault's id or name. With one vault open it may be left out. With several open, a call without it is refused (`VAULT_REQUIRED`) with the open vaults listed; a name two open vaults share is refused (`VAULT_AMBIGUOUS`); a vault that is not open (`VAULT_NOT_OPEN`) or is locked (`VAULT_LOCKED`) is refused; an entry that is not in the named vault (`NOT_FOUND`) or a session opened from another vault (`WRONG_VAULT`) is refused before anything is asked. An id is never looked up across vaults, since copies of a vault share entry ids. `entry_list`, `entry_search` and `credential_list` cover every open vault unless `vault` names one: each item carries its `vault` (`id`, `name`) and `skipped_vaults` lists open vaults that are locked. Reads and writes return the `vault` they used. The approval question, the secret typing rule, notes masking, the agent activity log and the team audit log all use the named vault, not the vault in front
- **Documents and knowledge base name the vault**: `document_read`, `document_create`, `document_update` and every `kb_` tool take `vault` the same way, with the same refusals; an article or asset id is checked against the named vault, and so is the folder given to `kb_context` or `document_create`. `kb_search` covers every open vault unless `vault` names one (or it is about one asset, `entry_id`, which needs its vault): hits from all vaults are ranked together, each carries its `vault`, and `skipped_vaults` lists open vaults that are locked. Reads return the `vault` they read; writes return the `vault` they changed. Masking and restoring `[SECRET_n]` tokens in documents and articles use the named vault
- **Sessions and their vault**: every session request acts in the vault the session was opened from, which Conduit reads from its own record, never from the agent. `connection_list` covers every open vault unless `vault` names one: each session carries the `vault` it was opened from (none for a local shell or a server typed in by hand), a session with no entry has `entry_id: null`, saved connections of every open vault carry their `vault`, and `skipped_vaults` lists open vaults that are locked. `connection_open_entry` takes `vault` like the entry tools and returns the `vault` the session came from (for a reused RDP or VNC session, the vault and entry that session was opened from). A `vault` that is not the session's is refused (`WRONG_VAULT`), and a session of a vault that is locked (`VAULT_LOCKED`) or no longer open (`VAULT_NOT_OPEN`) is refused. The typing tools (`terminal_execute`, `terminal_send_keys`, `rdp_type`, `vnc_type`, `website_type`, `website_fill_input`) type secret refs from the session's own vault, so a secret of that vault counts as its own asset's whichever vault is in front (whether it still asks depends on the secret typing rule); `vault` names another vault to type from, and the user is always asked first. Text an agent reads from a session is scrubbed of every open vault's secrets
- **Tool errors**: a failed call returns `{"error", "code", "reason"}`. `code` is the app's error code (for example `VAULT_LOCKED`), and `reason` is `open_elsewhere` when another device took the vault over, so agents can tell a locked vault from one that is open elsewhere
- **Agents side by side**: each MCP process is its own agent. A session becomes an agent's when it opens it or types, clicks or runs a command in it, and is free again when it closes, the agent exits, or after 15 idle minutes. `connection_list` shows each session's `owner` (`you`, `other_agent`, `free`); acting in another agent's session fails with `SESSION_IN_USE` (reading still works). `connection_open_entry` opens a new SSH session, and for RDP and VNC returns the entry's free open session (`reused: true`) instead of a second login. No MCP call can use a CLI agent's own terminal

### Safety & Controls
- **Local-socket isolation**: MCP server speaks over a Unix socket (or named pipe on Windows); the Unix socket and its folder are owner-only, and Conduit does not start the server if it cannot make them so. Nothing is exposed over the network.
- **The agent helper only talks to this user's Conduit**: on each start the app writes its address and a new random key to `agent-link.json`, a file only the user can read (next to the socket on macOS and Linux, in `%LOCALAPPDATA%\conduit` on Windows). Before sending anything else on a connection, the helper sends a random challenge and the app must answer with an HMAC of it under that key; the app then asks the helper the same before it takes the request. A link file other accounts can read or change is refused. On Windows the app listens on a new pipe name each start, read from the link file; the `CONDUIT_SOCKET_PATH` value in agent configs (`\\.\pipe\conduit`) only tells the helper which link file to read, so configs from earlier versions keep working. A helper from an earlier version is refused with `AGENT_LINK_REQUIRED` until the agent restarts it. A hello line over 1 KiB or a request line over 16 MiB is refused with `REQUEST_TOO_LARGE` before it is read further
- **Allow external agents** (Settings > Chats and agents, off by default): while off, every request from a program outside Conduit (an external agent, such as Claude Code or Codex run in your own terminal) is refused before any tool runs with `EXTERNAL_AGENTS_OFF` and a message that says where to turn the switch on. While on, any program running as you on this computer can use the tools; Conduit cannot tell programs apart. Agents Conduit starts itself (chats, terminal chats and CLI agent terminals) get their own session token in `CONDUIT_AGENT_TOKEN`, so they work with the switch off; a token ends when its agent ends or Conduit quits. Turning the switch off refuses the next call of any connected program and denies the questions external agents are still waiting on. Users from before the switch see a one-time notice that external agents are now off, with a button to the setting. This switch, the external agent approval mode, the last chat approval mode and the trusted vaults are read from `settings.json` when Conduit starts and then held in memory: they change only through Conduit's own screens, so another program that rewrites the file while Conduit runs does not change what agents may do. Every save tags them (`agent_rules_tag`, an HMAC-SHA256 under a random key the OS key store seals in `agent-rules.key` beside the settings file, one per data folder, so dev and production each have their own). At start, rules whose tag does not match (changed while Conduit was closed) go back to the ones that ask most: external agents off, both approval modes Ask, no vault trusted; a note says what was reset and why, once. The first start of a version with the tag keeps and tags rules that let agents do no more than a new install, with no note; no earlier version had these settings, so rules there with no tag and no key that let agents do more are reset with the same note. A start whose key the key store cannot open or make (a denied keychain prompt, a keyring still locked), or with no key store this time where one sealed the rules before (a Linux keyring that starts after Conduit), uses the rules that ask most until Conduit quits and says so, and leaves the saved rules, their tag and the key as they are, so they come back at the next start that opens the key; saving other agent settings in Settings meanwhile starts them over with a new key. Where no key store protects secrets and none ever sealed the rules (Linux without a system keyring), nothing is tagged: every start begins with the rules that ask most, a change lasts until Conduit quits, and the note says so when the file held more than a new install has
- **External agent approval mode** (Settings > Chats and agents, starts at Ask for changes on a fresh install and after the update): one mode covers every external agent and every terminal chat. Each call is classed Look, Act or Always-ask by the MCP tool it belongs to. Ask asks before Look and Act calls; Ask for changes runs Look calls and asks before Act calls; Full auto runs both. Always-ask actions (deleting an entry, revealing a secret) ask in every mode, and the secret typing rule still asks on its own in every mode. Closing a session or web tab the same agent opened is Look; closing anyone else's is Act. Questions pop up in Conduit's own approval dialog naming the agent, the tool, the session or entry, what the call would do and the vault, with Allow once or Deny (an external agent has no chat, so "This asset in this chat" is not offered). Deny returns `APPROVAL_DENIED` with the user's optional note. The agent waits with no time limit; if it disconnects or cancels the call, its question is taken down and nothing runs. After Allow once the call runs only if the vault the question named is still the open one. Changing the mode leaves waiting questions as they are and applies from the next call. While no vault is open, every external agent call is refused with `VAULT_LOCKED`. Native chats Conduit runs itself are not covered by this mode; terminal chats are
- **Per-tool rate limiting**: Token-bucket limits sized per tool (e.g. screenshots 30/min, click/type 60/min, ssh_key_generate 6/min). Every registered tool has an explicit limit; nothing falls through to a generic default.
- **Tier-aware gatekeeper**: IPC server only accepts connections when `mcp_enabled` is true (or in local mode). Socket file is removed on stop; defense-in-depth tier check on every IPC request.
- **Every request is checked before it is read**: each request type the socket takes has a declared shape (`electron/ipc-server/request-shapes.ts`): text with a length cap, finite numbers in a range (coordinates, sizes, times), whole numbers where needed, choices from a list, flags, lists and plain objects of bounded size. A field the shape does not name is dropped, so no handler, guard or log line sees an unchecked value; a request that does not fit is refused with `INVALID_REQUEST` (after the "Allow external agents" refusal, which comes first) and logged as refused, with nothing of what it carried. The MCP helper also checks every tool's arguments against the tool's input schema before the tool runs, and refuses with `INVALID_ARGUMENTS`. Scripts Conduit builds for a page never paste a caller's value in as code: text goes in as JSON, and the WebView2 click, move, drag and scroll scripts take finite numbers only, as one JSON argument
- **Secrets without exposure**: agents use your secrets without seeing them; a secret is typed with no question only where the agent can't read it back, and anything else needs your OK. Agents get refs (`{{secret:<id>}}`, `{{cred:<id>[.username|.totp]}}`) instead of values. `terminal_execute`, `terminal_send_keys`, `rdp_type`, `vnc_type`, `website_type`, `website_fill_input` and `connection_open` swap refs for real values inside the app; `website_execute_js` refuses refs. Terminal screens, command output and page reads have vault secret values replaced with refs before the agent sees them. That scrubbing stops accidents only: it matches values of 6 or more characters as typed, percent-encoded or form-encoded, and any other encoding or a short value gets past it, so the typing rule below is what keeps a secret from the agent. Screenshots are pictures and are not scrubbed
- **Approval questions show the whole action**: the approval dialog and a chat's question card show the full command, text or address an agent sent, however long, in a block that scrolls (a long one says to scroll). Control characters and text direction overrides in it show as escapes (`\x1B`, `\u202E`), so a command cannot hide or reorder part of itself. The tray and notifications show a few words and say the rest is in Conduit; a question whose action does not fit there is answered only in Conduit. A paired phone gets the whole text (`docs/REMOTE_LINK.md`)
- **Secret typing rule**: a secret ref is typed with no question only with `website_fill_input` into a password field (`<input type="password">`, checked by the same script that fills it) of a page of the asset the secret belongs to (its own login, a secret in its notes, or the credential it signs in with), while the page is on the site saved on the entry (same host and port; an `https` site never matches an `http` page) and no agent script has run in that page since it loaded. The asset must also match its destination pin on this computer: a keyed hash of its type, address, port and login (and, for a secret in its notes, the entry that owns it), written when the user creates or edits the entry in this app or allows a typing question for it; an asset whose address or login changed on another device or the server, or one with no pin yet, counts as another asset. Everywhere else the agent could read the secret back, so it is an always-ask question in the approval dialog naming the agent, the secrets, where they would go and the vault: Allow once or Deny, in every approval mode. On the secret's own asset the question says how the agent could read it there: a ref in a `terminal_execute` command line (the output can show it, encoded or not), `terminal_send_keys` (Conduit can't tell whether a remote terminal is at a password prompt that hides what is typed), `rdp_type` and `vnc_type` (a screenshot can show it), `website_type` or a field that is not a password field (the page shows it), a page the agent ran a script in (the script could pass it on), and a page in a WebView2 session (Conduit can't check the field or tell one page from the next). Off its asset (a local shell, a server named in `connection_open`, `connection_open` with a stored `credential_id`, another asset, a page off the saved site, a frame from another origin or a page where nothing has focus for `website_type`) it says the secret does not belong there. A username (`{{cred:<id>.username}}`) is not secret, since `credential_read` shows it, so it goes into any session of its own asset with no question. Short secrets, PINs and one-time codes follow the same rule. After a secret is typed into a page, by an agent or by Conduit itself (its autofill, the button or the fill on page load, or typing a login or a secret into the page from the app), `website_execute_js`, `website_screenshot` and `website_read_content` on that page always ask, saying a secret was typed there, until the tab loads another page. A page script (`website_execute_js`, the only tool that runs the agent's own code in a page) keeps asking until then whatever a check finds, saying the page was given a secret and a script could still read it: a script reaches what the page keeps in memory (a login field it removed but still holds, a copy of the value), which no check can see. For the tools that only see what the page shows (screenshots, reads, element lists, title, address, and the copy and paste limits), one kind of page stops asking sooner, so a single-page app that signs in without loading a new page stops asking once its login form is gone: one whose every secret went in by a fill into a password field (the unasked `website_fill_input`, or Conduit's autofill into a password field of a page no agent ran a script in), done and noted in a world of Conduit's own, where no agent input that could change text has reached the page since (any `website_type`, another `website_fill_input`, `website_mouse_drag`, `website_execute_js`, a `website_click` other than one plain left click, and every `website_send_key` but Enter), and where a check in that world, right before an agent request decides whether to ask and when the app changes its route, finds every filled password field gone from the page unedited and the value in no form field, attribute, page text, open shadow root, same-origin frame, address or title. Any other secret (typed with `website_type`, filled into another kind of field, or edited afterwards) is held until the tab loads another page, since it can end up where no check sees it or in a form no exact match finds. A page that does not answer a check in 1.5 seconds keeps holding the secret, so the request asks; only the page in front of the request's own session is checked, and a request whose agent stopped waiting meanwhile never runs. The browser puts text field values back into a page the tab returns to (back, forward, reload) as a new document, so a value a tab ever typed anywhere but a password field marks every page that may be such a return, from before the browser shows it, until Conduit's world says the page loaded as a new page, and so does input that could copy the page's text out of it: `website_send_key` with Ctrl, Cmd or Alt, Shift with a named key, or a named key other than Enter, Backspace, Delete, Escape, Space, the arrows, Home, End, Page Up and Page Down; `website_click` other than a single left click; and every `website_mouse_drag` (a selection is the clipboard on Linux, so selecting counts as copying); and once an agent request reaches such a page, before that request runs, the page itself can't put the secret on the clipboard (a site's own "copy" button): a guard in a world of its own cancels any copy or cut whose text holds a value typed there, looking before any of the page's handlers and again after each, the page may not use the clipboard write API, and before every agent request a typed value of such a page is taken off the clipboard; a page only the user uses is never limited, so its copy buttons work; while any page of any web session holds a typed secret, or the page after it, agent input on every web page that could paste asks too: `website_send_key` with Ctrl+V or Cmd+V, Shift+Insert, the context-menu key or Shift+F10, a right or middle click (the primary selection on Linux), and every drag; the page title, address and element list carry no field values and do not ask. The values typed into a page are kept in the main process for one page more, and dropped when the tab closes: if the next page's address or title holds one, as typed or percent- or form-encoded (a form sent with GET), those reads and the address, title, tab list and element list reads ask too. Nothing an agent's page script leaves behind may see a later secret: every web session shares one persistent browser session, and a script can register a service worker on its page's site (from a file the site serves; a blob or data address is refused) or write the site's Cache Storage, both of which outlive the page, the tab and a restart and see the site's later requests, a sign-in included. So the site of a page an agent runs a script on (the page's security origin as the browser keeps it, so a `blob:` or `about:blank` page an https page made counts as that page's site; a page whose origin can't be read runs no script) is written to `agent-script-sites.json` in the data folder, whole through a temporary file, before the script runs (a script whose site can't be written does not run, and nothing of it is kept), and the site is held from then while any page that may run code the agent left is open: the scripted page, every page of the site open when the script ran, and every page of it whose load a service worker handled while the site was held (a page whose load no worker handled is let go once Conduit's own world says so). While the site is held its service worker scripts are refused, so neither the agent's script nor code it planted can register a worker or update one, and every page that holds it counts as a page an agent ran a script in. Once the last such page is gone, the site's service workers and Cache Storage are removed, at the next start for a site a quit or crash left. When that file is missing or can't be read at start (removed, torn by a crash, or not yet written by this version), every site counts as held until every site's service workers and Cache Storage are removed; that keeps cookies and site storage, so nobody is signed out, and costs only offline copies a site rebuilds on its next visit. In a WebView2 session the page limits are the whole session's, and its own browser storage is not cleaned. The fill on page load skips a page an agent ran a script in; the Autofill button asks first ("Fill your login into this page?", saying an agent ran a script there) and fills only on Fill, asking again if the page changed meanwhile. In a WebView2 session a script run by an agent counts for the whole session. The agent waits for the answer. After Allow once nothing is typed or read if the destination, the page, the open vault or the agent's connection changed meanwhile
- **Reveal approval**: `credential_read` with `reveal: true` asks the user in the approval dialog, naming the agent, the secret, its vault and the agent's reason. Allow once returns the plain value; Deny returns `APPROVAL_DENIED` with the user's optional note. The agent waits until the user answers: there is no time limit, and with no window open the question waits for the next one. Locking a vault, or locking or closing a team vault, denies every waiting question about that vault; questions about other open vaults keep waiting
- **Agent activity** (Tools > Agent Activity, Cmd/Ctrl+Shift+A; opens as a tab of its own): every request an agent sends to Conduit's tools writes one record in the main process, whether it came through the MCP server or straight to the socket, and whatever stopped it (the "Allow external agents" switch, the plan, the approval mode, the user or an error). A record holds the time, the agent (an external agent's name is the one the program gives itself, shown as "(self-declared)"; an agent Conduit started shows "(started by Conduit)"), the chat (empty until chats exist), the tool, the vault and the entry or session, the result (Ran, Denied, Failed or Refused) and what allowed it (Allow once, This asset, the approval mode, or no approval needed). Secret values never reach a record: only the text of commands, typed text, addresses and searches is kept, after vault secret values and `!!secret!!` spans are scrubbed out, and typed text that is one lone word of 6 or more characters (it could be a password or a code) is left out, as is all text while no vault is open to scrub it. Error messages and replies are never kept, only the error code. Records are kept 90 days, only on this computer, encrypted (AES-256-GCM under a key sealed by the system keychain, Windows credential store or keyring), and never synced. A record that does not open is never removed: it counts as unreadable. When no record opens under the key (a key file from another install), the whole log counts as unreadable and is kept as it is until the user starts over. A tool call a chat's user denied never reaches the main process, so the chat writes its record itself. A record also names the chat that sent it with its provider (Claude or Codex), why the user was asked (the mode that asks, an always-ask action, showing a secret, or typing a secret where an agent could read it) and who answered and how (in Conduit's window, from a notification, on a paired phone by name, or Conduit itself when the agent stopped waiting or the vault locked). Each saved record holds a digest of the one before it, so a record taken out of the log or moved shows as a warning in the view; dropping records older than 90 days is not a break. The view is a timeline grouped by day (time, outcome, the action in plain words with its asset, vault, and who acted: the agent and its chat), with colour only for outcomes worth a look (Denied in the warning colour, Failed in the danger colour; Allowed and Blocked stay quiet, and "asked" marks when the user was asked). It filters by outcome (or only what asked), vault, agent, provider and kind (tools, secrets, memory, scheduled chats and their runs, phone), searches every word in the action, the text sent, the asset, the vault, the agent and the chat, and updates while open as agents act. Selecting a row opens its details: the full text sent, the tool, the approval, why it asked, who answered, the error code and how long it took, with Open chat, Open asset and "This chat's activity" (the log of that chat only). Export CSV or JSON writes every record the filters match (a cell that starts like a spreadsheet formula is written as text). It shows only the signed-in account's records, and a locked vault's records are hidden until it is unlocked. If the system's secure storage is not available, activity is kept only until Conduit quits and the screen says so; if the saved log can no longer be opened, it is kept as it is and the screen offers to delete it and start a new log. A team vault change an agent makes (create, change, delete or reveal) also goes to the team audit log, tagged with the agent. The MCP process no longer writes its own `~/.config/conduit/audit.log`
- Standalone operation fallback (MCP server stays alive if the main app's connection blips — reconnects on next request)
- **No Node.js needed**: every place Conduit says how to start its MCP server (Claude and Codex chats, CLI agent terminals' `.mcp.json` and `.codex/config.toml`, the in-app agent instruction files, the MCP setup dialog, `scripts/install-mcp.sh` and Conduit's entry in `~/.claude.json`) starts the agent helper, `conduit-mcp` in the app's `agent-helper` resources folder, so tools work for users without Node.js and for an app opened from Finder or the Dock, whose PATH has no Node. On a Linux AppImage, whose resources are mounted at a new path on every start, the setup commands, the agent folders and `~/.claude.json` name a copy of the helper in the data folder (`agent-helper/conduit-mcp`), refreshed when the app version changes; an entry still naming a helper or server script inside an AppImage mount is pointed at that copy on startup
- **The agent helper is its own program**: Conduit's MCP server ships as a Node single executable built on a pinned Node release (`scripts/agent-helper/`, `npm run build:agent-helper`, part of `npm run build`). It runs only its own script: Node options from `NODE_OPTIONS` or its command line are ignored. On macOS it is signed with its own identifier (`com.conduit.agent-helper`), the hardened runtime and one entitlement (`build/entitlements.agent-helper.plist`, JIT only), checked when the app is packaged and again after signing (`scripts/mac-sign.cjs`). The Conduit program itself does not run as plain Node: its `runAsNode` fuse is off. Older `~/.claude.json` entries that started a Conduit program as Node are pointed at the helper on startup; entries that run the shipped server script with the user's own Node keep working (`mcp/dist` still ships)

### In-App Agent Instructions (Auto-Generated)
- Auto-generates `CLAUDE.md` in the Claude Code agent working directory (`{userData}/conduit[-dev]/agent/claude-code/`) with MCP setup instructions and tool reference
- Auto-generates `AGENTS.md` in the Codex agent directory
- Scoped to Conduit-owned directories only — never written to the user's global `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, or a custom working directory, so Conduit instructions never leak into unrelated projects
- Managed sections written by builds up to v0.16.1 are stripped from the global files on launch (marker-based, user content preserved)
- Marker-based sections (`<!-- conduit-managed-start/end -->`) preserve user content in existing files
- Regenerated on every app launch with current version, socket path, and environment config
- Includes categorized tool reference built dynamically from the tool registry

---

## Import

- With more than one vault open, both imports ask which vault to import into ("Import into", "More than one vault is open.") and wait for an answer. With one vault open they import into it without asking

### Vault Export/Import (.conduit-export)
- Exports carry each entry's nesting; folder exports include everything nested under the folder's entries (knowledge articles, embedded secrets, child entries). Import restores the nesting and re-points secret links and embedded-secret owners at the new ids. Command entries import too
- Export a whole vault or individual folders to encrypted `.conduit-export` files. With several vaults open, the dialog asks "Export from" and exports only from the vault chosen
- User-provided passphrase encryption (PBKDF2-SHA256, 600k iterations, AES-256-GCM)
- Domain-separated key derivation (`conduit-export-v1`) to prevent key reuse
- Decrypt and preview before importing (shows source vault, folder tree, entry type counts)
- Import into vault root or specific target folder
- Fresh UUID generation for all imported entries/folders (safe to re-import)
- Credential reference remapping for included credentials, clearing for external refs
- Works across personal and team vaults (team sync auto-picks up imported entries)
- Topological folder creation order (parents before children)
- Export from vault switcher menu or folder context menu
- Import from vault switcher menu

### Devolutions Remote Desktop Manager (.rdm)
- File picker for .rdm (XML) export files
- Automatic credential decryption (per-type built-in keys, no passphrase needed)
- Supported types: SSH, RDP, VNC (AppleRemoteDesktop), Web, Group (folder + credential), Credential (PasswordList, ApiKey, simple), DataEntry/SecureNote (→ document), Document (local file read)
- Preview step: grouped by folder, status badges (ready, decrypt-failed, unsupported, duplicate)
- **Duplicate detection**: Entries matching by name + type + host are flagged as duplicates during preview, with "Overwrite All" or "Skip All" strategy prompt before import; an overwrite that changes the username or password keeps the old one in password history, like an edit
- Batch import with tier-limit enforcement (partial import)
- Folder structure recreation
- Group credential extraction
- CredentialConnectionID reference resolution
- Credential PasswordList flattening (one entry per list item, prefixed names)
- Secure note decryption and import as markdown document entries
- Document file import (reads local file content when referenced file exists)
- Import result summary (imported, skipped, overwritten, errors)
- Export import log to .log file

---

## Team Management (Website)

The website manages team subscriptions, seats and invitations. These account roles are separate from access to individual [team vaults](#team--shared-vaults-zero-knowledge).

### Team Lifecycle
- **Creation**: Team setup form with name, slug (auto-generated, editable), seat count (1-100), billing interval (monthly/annual)
- **Stripe checkout**: Per-seat subscription (pricing managed in the production `tiers` table: Appwrite console, database `conduit`, columns `name`, `price_monthly`, `price_annual`)
- **Webhook provisioning**: On successful checkout, webhook creates the team, adds owner as admin, sets tier to Team
- **Pro upgrade path**: Users upgrading from Pro receive prorated credit; old subscription auto-canceled
- **Dissolution**: Canceling team subscription downgrades all members to Free, removes memberships

### Team Dashboard (`/account/team`)
- Team name, slug, role badge (Admin/Member)
- Seat usage display (members + pending invitations vs. max seats)
- Inline seat adjustment with prorated cost preview
- Member list with avatars, roles, and admin controls (role toggle, remove)
- Pending invitations with revoke capability
- Billing management link (Stripe Customer Portal)
- "Team created!" banner on successful checkout redirect

### Invitations
- Email-based invitation system with admin/member role selection
- 7-day expiring tokens (auto-generated by DB)
- Invitation emails sent via Resend with branded dark-theme template
- Acceptance flow: validates token, checks expiration, prevents multi-team membership
- On accept: adds member, sets tier to Team, increments Stripe seat quantity
- The desktop app accepts through the same route with a bearer token (no direct `team_members` insert); the database refuses any member past `teams.max_seats` or in a team without a live plan
- Decline and admin revoke supported
- Pending invitations shown to recipients on their account page with accept/decline

### Seat Management
- Admins can adjust seat count (1-100) from the dashboard
- Cannot reduce below current members + pending invitations
- Stripe subscription quantity updated with prorations
- "Add Seats" button prominently shown when at capacity
- Inline "Add a Seat" option in invite form when seats exhausted

### Member Management
- Role changes (admin ↔ member) with last-admin protection
- Member removal downgrades removed user to Free tier, decrements Stripe quantity
- Owner cannot be removed (protected in API)
- Self-removal not allowed (prevents accidental team abandonment)

### Owner Self-Add (`/api/team/add-self`)
- Idempotent endpoint for team owner to ensure they're in `team_members`
- Repair mechanism if webhook failed to insert owner
- Sets profile tier and primary_team_id

### Constraints
- One team per user (enforced on invite accept and team creation)
- Only team admins can invite, revoke, change roles, adjust seats, manage billing
- Team owner is immutable — dissolution requires subscription cancellation
- Email-tied invitations must match authenticated user's email

---

## Authentication & Accounts

- Browser-based authentication via conduitdesktop.com
  - Sign-in and registration open system browser (no in-app auth forms)
  - Deep link callback (`conduit://auth/callback#user_id=...&session=...`) receives the verified Appwrite session after browser auth. The page address carries a `state` the website echoes on the link. The link is taken without asking only when its state belongs to a sign-in or sign-up page the app opened in the last 10 minutes and no other account is signed in; a link with no state, an older state or another account asks "Sign in to Conduit as (email)?" first, and a link with a state the app never gave out is refused
  - MFA verification and enrollment handled on website
  - Interstitial "Opening Conduit..." page with fallback manual button
- Email confirmation flow via website
- Session secret stored encrypted with Electron `safeStorage`; calls to the website API use a short-lived Appwrite JWT
- Nothing secret is ever saved unencrypted. Where the computer has no key store that protects it (Linux without a system keyring such as GNOME Keyring or KWallet, or a keychain Conduit can't use), the session and the team identity key are kept in memory only, so the user signs in and recovers the team key again at each start; a short note says why once per start, and the team access setup says so too. Copies left unencrypted by earlier versions are removed at the next start (a team key is sealed instead where the key store protects it). Automatic unlock, saved chats and the agent activity log already stay off on such computers. When the key store works but gave Conduit no key at this start (a refused or cancelled prompt, or a Linux keyring that is locked or not running), nothing new is saved in that run either, a saved session and team key are kept for the next start, and the note says to quit and open Conduit again. A new team key is refused while a saved one waits, since it would replace that key's recovery backup. On Linux a session, team key, saved unlock or paired phone link sealed while there was no keyring key is removed at such a start, because anyone could open it (a phone must then be paired again)
- Deep linking for OAuth callbacks (conduit:// protocol)
- Sign-out with session cleanup; signing out locks every open vault
- User profile retrieval
- Token usage metrics from backend
- Auth modes: authenticated, cached (offline), local (standalone)
- Background re-authentication every 60s in cached mode
- TOTP multi-factor authentication (MFA) via website
  - MFA enrollment on website account security page
  - TOTP verification on website during login flow
  - MFA is required in production; a restored session has already passed it, so restart skips the prompt
  - A local Appwrite stack (dev) skips the MFA requirement
  - Local mode unaffected by MFA requirements
- Environment configuration (preview/production)
  - `CONDUIT_ENV` flag selects the Appwrite endpoint and project, website URL, and local data directory
  - Dev defaults to preview, builds default to production
  - Separate local storage paths per environment: `conduit/` (production) vs `conduit-dev/` (preview)
  - Independent vault, settings, auth session, chat DB, and IPC socket per environment
  - Dev and production instances can run simultaneously without conflicts
- **Backend: self-hosted Appwrite** (moved from Supabase in October 2026; `docs/APPWRITE.md`)
  - One Appwrite Function, `api`, takes the same table, RPC and storage requests the apps sent to Supabase and enforces the old rules, now in TypeScript
  - Production at `appwrite.cloudwise.ca`; dev runs a local stack in Docker (`npm run appwrite:setup`, `docs/LOCAL_APPWRITE.md`)
  - Device fingerprint and abuse check moved from the retired conduit-backend to the `submit_fingerprint` RPC
  - Daily server job purges old audit log entries, stale lease rows and orphaned backup files

---

## Settings & Preferences

### Window
- Remember window size and position across launches (persisted in ui-state.json)
- Maximized state restored on relaunch
- Position validated against connected displays (falls back to centered if saved position is offscreen)
- Every window and web session view runs in Chromium's sandbox. The app's own pages (main window, credential picker, toast overlay, menus) run only their bundled scripts under a Content-Security-Policy: no remote scripts, no eval, and no network but the published release notes. A web tab's icon is fetched by the app in the page's own session and shown as an image it already holds

### Appearance
- **Compact look**: a restyle inspired by the modern VS Code UI, applied to Conduit's unchanged layout. Every control stays where it was; only the styling changes
  - System UI font at 13px (12px buttons and labels, 11px metadata); terminal fonts are unchanged
  - 26px buttons and fields with 4px corners, 22px list and tree rows, 8px-radius menus, dialogs and toasts
  - Neutral gray selection; the accent marks primary buttons, focus rings, links, badges, progress, the 2px accent line and connection state
  - Visible keyboard focus ring on every control; thin 8px scrollbars
  - Text meets WCAG AA contrast in every color scheme, in dark and light
- Settings > Appearance, top to bottom: Icon pack, Color scheme, then the Mode and Zoom rows
- **Icon pack**: six selectable packs, each card previewing eight of its icons
  - **Lucide** (default, bundled so it draws on the first frame), Phosphor, **Hugeicons** (new), Material Symbols, Fluent, and Tabler (Classic, the icons Conduit used before)
  - The other five packs load on demand; picking one previews it live in the main window, the toast overlay and the credential picker; Save keeps it, Cancel reverts it
  - Popup menus draw their icons from the active pack too
  - Custom entry icons that have a twin in the packs (30 of the 65 in the icon picker, such as terminal, server, globe, key and folder) follow the active pack; brand logos and the rest stay Tabler in every pack. The stored icon name never changes, so older builds and other devices read the same vault data
  - Third-party icon licenses ship with the app (`public/licenses/third-party-icons.txt`)
- **Color Scheme**: 7 universal schemes, each with a dark and a light variant
  - **Modern** (default): neutral grays with Conduit's sky blue accent
  - Ocean, Ember, Forest, Amethyst, Rose, Midnight
- **Mode**: Dark, Light, or System (default; follows the OS)
- Zoom slider (75%-150%)
- The native window background follows the scheme, so resizing never flashes a different color
- **Platform themes retired**: the macOS, Windows and Ubuntu themes and their six native color schemes are gone
  - A one-time migration, run before the first paint, moves their users to the new look and keeps the icons they saw: macOS keeps Phosphor, Windows keeps Fluent, Ubuntu keeps Tabler (Classic); Ubuntu's Yaru Orange becomes Ember and the other native schemes become Modern
  - Users of the old default (Ocean with the default theme) move to Modern with Lucide; any other universal scheme is kept

### Settings dialog
- Every page opens with its title; the Security, Backup and Sync pages put their vault picker beside it. Settings are rows (a label, at most one hint line, the control on the right), grouped under section labels, with no cards inside the dialog
- The nav uses sentence case and neutral glyphs (a bookmark for Memory, a speech bubble for Chats and agents)
- A selected icon pack or color scheme card shows a check and a stronger neutral edge, not the accent

### Sessions
- Terminal, SSH, RDP and Web have settings pages. Terminal includes the default shell for local terminals.

### Chats and agents
- Starting folder for terminal chats
- **Allow external agents** and the **External agent approval mode** (see MCP Server, Safety & Controls)
- **Delete old chats** after a set time, and saved screenshots: Conduit's copy kept encrypted for 30 days, with "Delete screenshots now"; Claude Code and Codex keep their own copy in their chat history (see Native Chats)
- MCP setup and the agent terminal font size
- **Providers on this computer**: Claude Code and Codex, each with where it is, its version against the tested one, and on "Check sign-in" how it is signed in, with one line on using your own API key in that program
- **Open agent activity** opens the same log as **Tools > Agent activity**.

### Memory
- Every open vault's memories, the To review list, the memory home and the **Use memory** switch (see AI & Chat, Memory)

### Phone
- **Paired phones** lists devices and lets you pair or remove an iPhone or iPad. See [phone pairing](#phones-as-remotes-pairing).
- **Get the phone app** shows the App Store QR code and explains how to share a personal vault file.

### Team
- Members, vaults and the **Agent trust** switch for admins. Members see this setting read-only.

### Account
- Sign-in details, plan, trial status where applicable, and Sign out.

### General
- Choose the startup vaults, set **Start at login**, check for updates or change **Get beta updates**.

### Vaults
- **All vaults** sets idle locking and lists trusted vaults. Choose **Stop trusting** to revoke trust on this computer.
- **Security** controls Quick Unlock, automatic unlock at startup and agent trust for the selected vault. You can also encrypt secrets in notes here.
- **Backup** manages local backups and optional cloud backups for the selected personal vault.
- **Sync** shows the plan, devices, sync state and changes to review.

---

## UI & UX

### Splash Screen
- Native HTML splash screen shown immediately on launch before React mounts
- Branded loading state eliminates blank white flash during app initialization
- Fades out (400ms transition) once React is ready

### Onboarding
- Tier-aware onboarding wizard for first-time users, signed in or in local mode (local mode sees the Free steps, so the Pro and Team steps stay hidden; What's New opens for local mode too)
- Free tier: 7 steps (What Conduit does, Chats and approvals, Your vaults, Trusted vaults, Connections, Organize, External agents); every step shows a real capture of the app in the window's light or dark mode
- The sign-in screen and About say "Chat with your AI agent. You stay in charge." and name chats with approvals
- Pro tier: 9 steps (adds Your phone, Multi-Device Sync)
- Team tier: 12 steps (adds Team Vaults, Permissions, Audit Trail)
- One 720px column per step: a real capture of the app cropped to what the step shows (readable at 1:1, no pointer), the title with a "Pro feature" or "Team feature" tag where the step needs a plan, one line of text, then the details; the step count, Skip, Back and Next stay pinned at the bottom of the column
- Skip ends it at any point; Escape does nothing, so a stray key never ends the tour
- Existing users see onboarding already completed (settings migration)
- Replayable via "Getting Started" button in Help dialog

### Window Layout
- **Three panes**: chats on the left, the open sessions and their tabs in the middle, vaults on the right. An account with no chats sees "No chats yet" in the chat list
- **Narrow windows**: when chats and vaults beside the sessions would leave them less than 480px, chats and vaults fold into one rail on the left with a Chats / Vaults switch at its top. They unfold again when the window grows
- **Hide and show**: Hide chats and Hide vaults sit in each pane's header, and the rail's own button hides both. Hide chats and Show chats use a sidebar icon (a panel with an arrow pointing in or out), the same pair in every icon pack. Show chats then sits at the start of the first tab bar and Show vaults at the end. Cmd+B / Ctrl+B shows or hides vaults (in the rail it first switches to vaults)
- **Vault panel width**: drag the vault panel's edge (or the rail's) wider or narrower, from 240px up to 560px, never squeezing the sessions below 480px
  - The width, which panes are open and the rail's choice are remembered across restarts
- **Room for sessions**: web sessions stay live beside the panes; RDP, VNC and terminals resize to fit
- **Title bar (macOS)**: every pane's header is part of the window's title bar, and the leftmost one makes room for the window buttons

### Vaults Panel
- **Open sessions in the Chats list**: each chat with open sessions shows them under its row, behind a "2 open sessions" fold, with their kind, name and state; a click opens the chat on that session's sub-tab, and the x on hover ends it. Sessions that belong to no chat in the list sit at the top in their own groups, each shown only when it has sessions: Opened by you, External agents (with a robot mark and each agent's self-declared name) and Other chats (a chat the list does not show, by its name); a click brings the tab forward, and an agent's session that has no tab (a web page or a command an external agent runs) says the agent keeps it. The Vaults pane lists no sessions. The rows follow the app as sessions open and close, including a session that ends by itself: a remote shell that exits, an SSH, RDP or VNC connection the far side drops, a web page that closes itself, a command that finishes or a local shell that exits leaves the list, and `connection_list` then lists its entry as a saved connection. A session the app closes without you (an agent's `connection_close`, a chat ending or its sessions closing after the agent is done, a lock) also takes its tab away
- **One section per vault**: every open vault (personal and team) has its own collapsible section with its own tree: personal vaults first, then team vaults, each by name, so a vault keeps its place when it locks and unlocks. Locked vaults listed for unlocking sit in the same order. Each section shows the vault's name, an open or locked padlock, a "Team" tag and the team edge for team vaults, and a Lock button that locks only that vault. Collapsed sections stay collapsed across restarts
- **Locked vaults stay listed**: the five most recent vault files and every team vault you can open, when they are not open, follow the open ones, greyed, with Unlock. Unlock asks for a personal vault's password (or Touch ID) and opens a team vault with this device's team key, as the vault menu does. A vault open on another device is listed greyed with the reason
- **Names**: a personal vault is named by its file, exactly as the approval questions and the agent tools name it. A long name wraps to a second line and is cut short only after two, with the full name and its file shown on hover
- **The vault in front**: working in a vault's tree brings that vault to front (no password, nothing closes), so Home, Knowledge, the entry and folder screens and the + buttons follow the vault you work in; its name shows a little stronger. Every step taken on a row (open, edit, rename, move, delete, copy, favorite, open external, open with a stored login) names that row's own vault
- **Drag and drop** moves entries and folders within their own vault. A drop on another vault is refused with "Entries move only within their own vault." (the app has no move between vaults)
- **One search over every open vault**: "Search all open vaults" lists the hits of each open vault, each hit tagged with its vault's name, under "Results from N open vaults". Locked vaults and vaults open on another device are not searched, and the results say which ("Old servers is locked, so it was not searched.")
- Each vault's tree: folders and entries, its own knowledge base badges, its own plan limit locks; favorites filter (with persisted state) applies to every vault; favorites-only view groups favorited entries by folder path
- Search field shows a clear (✕) button once text is entered; Escape also clears it
- Context menu: open, edit, duplicate, copy host, move, delete
- Inline folder creation
- The vault menu (open a vault file, create a vault, team vaults, lock the vault in front) opens from the folder button in the header
- A Trusted badge or an "Agents ask first" button sits beside each open personal vault's name, and beside a team vault's when its team allows agent trust (see Trusted Vaults)
- When the personal vault in front unlocks by itself at start on this computer, its padlock says so on hover ("Unlocks automatically on this computer")
- **Look**: the header row reads "Vaults", is 38px, level with the pane tab bars, on the same bar color; 22px tree rows with neutral gray selection; favorite stars in their own yellow; the vault menu shares the popup menu look (24px rows, 8px-radius panel)

### Tab Bar
- Multi-session tabs
- **Chat tab**: the open chat's tab sits in the first pane right after Home (first while no vault is open), before the session tabs. It cannot be closed or dragged away. Split a session tab to the right to keep the chat beside it
- **Agent mark**: a session tab an external agent opened shows a small robot mark; hover it for the agent's self-declared name
- Close tab (Cmd+W)
- Tab navigation: next (Cmd+Tab), previous (Cmd+Shift+Tab)
- Active tab highlighting
- **Pill tabs**: the same look as the iPad app. The active tab is a rounded pill tinted with the accent color; inactive tabs show a rounded hover fill. The bar is 38px, tabs are 28px with 16px icons
- **Unified title bar (macOS)**: no separate system title bar. The window buttons sit in the app's top row (the chat list or rail header, or the top-left pane's tab bar when neither is shown), and empty space in the top row moves the window. A banner shown above the bars takes the window buttons instead; full screen drops the space kept for them. Windows and Linux keep their native title bar
- Every tab keeps its close button visible, and its status dot (connected, connecting, error) after the title
- Tabs shrink to fit the pane, the title truncating first, down to a 78px minimum; only then does the strip scroll

### Split-View Pane Layout
- **Drag-to-split**: Drag a tab from the tab bar to any edge of the content area to split into side-by-side or stacked panes
- **Drop zones**: Five drop targets (center, left, right, top, bottom) with theme-aware visual feedback (accent outline over a tinted fill)
- **Binary tree layout**: Panes organized as a binary tree (branch = split, leaf = pane) via `react-resizable-panels`
- **Per-pane tab bars**: Each pane has its own tab bar with close, reorder, and context menu actions
- **Tab reordering**: Drag tabs within a pane to reorder, or across panes to move sessions
- **Context menu split**: Right-click a tab → "Split Right" or "Split Down" to move it to a new split
- **Pane auto-collapse**: Closing the last tab in a pane collapses it, promoting the sibling to fill the space
- **Resize handles**: Draggable dividers between panes with hover-highlight feedback
- **Restore to full screen**: Closing all split panes returns to single-pane layout
- **Focused pane tracking**: Click inside a pane to set focus
- **Session preservation**: Terminal and command sessions (xterm.js instances) preserved across split/collapse via global registries — no loss of scrollback or history
- **RDP resize**: Immediate CSS scaling on split, followed by debounced native RDPEDISP resize with HiDPI/Retina support
- **Terminal resize**: FitAddon recomputes rows/cols on container resize; backend notified via `terminal_resize`. A terminal in a hidden tab is never refitted, so its shell keeps its size while the tab is in the back
- **Many terminal tabs**: Only the 8 terminals shown most recently keep a WebGL renderer (the browser allows about 16 per page); the rest draw with xterm's DOM renderer until brought to the front. A lost WebGL context falls back to the DOM renderer until the terminal is shown again
- **Layout-changed event**: All session types listen for `conduit:layout-changed` to adapt to pane size changes
- **Native webview handling**: Webviews hidden during drag operations to prevent overlay conflicts with drop zones
- **New session from pane**: "+" button in pane tab bar to create a new local shell session directly in that pane

### Keyboard Shortcuts
Every key with Cmd (Ctrl on Windows and Linux) that has a menu item is registered by the menu, so it works wherever the cursor is, the chat's message box included, and is never handled twice. Help > Keyboard Shortcuts lists them all.
- Cmd+N / Ctrl+N: New chat; Cmd+Shift+K / Ctrl+Shift+K: Quick Connect (Cmd+K stays free)
- Cmd+Alt+Down and Cmd+Alt+Up (Ctrl+Alt on Windows and Linux): Next and previous chat of the Chats list
- Cmd+Shift+U / Ctrl+Shift+U: Needs you
- Cmd+T / Ctrl+T: New local terminal
- Cmd+W / Ctrl+W: Close the open tab; with no tab that can close (the chat and Home are pinned) the window hides to the tray as its close button does. Cmd+Shift+W / Ctrl+Shift+W: Close window
- Cmd+B / Ctrl+B: Show or hide the Vaults pane; Cmd+Shift+B / Ctrl+Shift+B: Show or hide the Chats pane
- Cmd+E / Ctrl+E: New entry; Cmd+Shift+N / Ctrl+Shift+N: New folder; Cmd+O / Ctrl+O: Open vault
- Cmd+Shift+L / Ctrl+Shift+L: Lock all vaults
- Cmd+Shift+H / Ctrl+Shift+H: Home
- Cmd+, / Ctrl+,: Settings; Cmd+G / Ctrl+G: Password generator; F1: Help
- Cmd+Shift+Space / Ctrl+Shift+Space: Credential Picker (global, works when app is in tray)
- Window only: Ctrl+Tab and Ctrl+Shift+Tab move between tabs and Cmd+\ / Ctrl+\ and Cmd+Shift+\ / Ctrl+Shift+\ split right and down; these work in a text field too. Delete (or Backspace on macOS) deletes the selected entry or folder and, like the tree's F2 rename, is left to a text field that has focus. A session with keyboard focus (terminal, RDP, VNC) takes every key

### Dialogs
- Vault unlock
- Cloud restore
- Password generator
- Settings (tabbed)
- What's New (post-update release notes carousel with in-app link support)
- About
- Help
- Import (RDM)
- MCP approval (external agents' questions, with Allow once or Deny)
- Let agents use a vault (the trust warning) and the start prompt that unlocks trusted vaults (see Trusted Vaults)
- Lock warning when chats use the vault ("Lock and pause N chats") or its articles have unsaved changes ("Lock and discard changes")
- Pair a phone (see Phones as Remotes)
- **Look**: every dialog shares one style (8px corners, 13px semibold title, footer buttons on the right) while keeping its width, content order and controls. Each dialog closes exactly as before: Escape, a click outside and the close button work only where they did

### Notifications & Indicators
- **Settings, General, Desktop**: Start at login (acts at once; the same system entry as the tray menu's checkbox, so Linux without a tray can reach it)
- Cloud backup status of the vault in front, in the Vaults footer
- Personal vault sync status in the sidebar, with "N to review" when conflicts are queued
- Sync banners above the main area (soft lock, side files paused, file missing, different vault or newer format, held changes from an older app, copy to review, changes need review)
- Offline mode banner
- Auto-update notification
- **Unified toast notification system**: Global `toast.success()`, `toast.error()`, `toast.warning()`, `toast.info()` API
  - Configurable messages with persistent or auto-dismiss (5s default) behavior
  - Action buttons (primary/default variants) with custom click handlers
  - **Look**: 8px-radius cards on the overlay surface with a 16px icon in the type's color (no colored side bar), compact buttons and a thin progress bar; the window's size and corner position are unchanged
  - Queue management: max 5 visible toasts, oldest non-persistent auto-dismissed on overflow
  - Smooth toast-in/toast-out animations, works from anywhere in the app
  - **Native overlay rendering**: Notifications float above native RDP, VNC, and web sessions in a transparent overlay window
    - Always visible even when remote sessions are active (native views no longer obscure toasts)
    - Click-through when not hovered — mouse events pass to the app below
    - Interactive on hover for dismissing or clicking action buttons
    - Theme-synced with the main window (dark/light)
    - Auto-hides when the app is minimized or unfocused
- Connection error overlay: friendly error messages for SSH, VNC, web, and terminal failures with reconnect/close actions
- Error tooltip on tab status dot (hover red dot to see error message)
- Mid-session disconnect detection: SSH drops, VNC server closes, and web load failures update UI in real-time
- Local shell auto-close: clean exit (code 0) removes tab; non-zero shows error overlay

### Home Dashboard
- **The app opens on the Chat tab.** Home is the first pinned tab, with the Chat tab right after it, and is there while any vault is open; it has no close button, cannot be dragged away, and comes back after a lock. A first unlock never jumps to it
- **Getting back**: Cmd+Shift+H (Ctrl+Shift+H on Windows and Linux), View > Home in the app menu, or the pinned Home tab (the Chat tab is pinned instead while no vault is open); an empty pane shows Home too, in one column when the pane is narrow
- **Every open vault at once**: the header counts each open vault by name ("Work: 12 entries · Lab: 3 entries"), and every card lists rows from all of them, naming the vault on each row when several are open. Opening a row brings its vault to front first, as a click in its tree would
- **Recently connected**: the last 8 entries opened on this device across the open vaults ("Open" for one that is open now); click to open, and Copy password and View info appear over the time on hover
- **Favorites**: the starred entries of every open vault; click to open, with the same Copy password and View info actions
- Copy password is not offered for an entry your plan locks, and the app refuses it for those entries
- **Needs attention** (only when something is wrong): each item names its vault: changes to review, sync paused or failing, backups that failed or are older than a set number of days (read for each open personal vault), passwords older than a set age, and the plan's connection limit. The device limit and a trial that ends soon are about the account and name no vault
- **AI activity**: recent tool calls from AI agents on this device in every vault, read from the agent activity log (tool, target entry with its type icon, its vault, result and time only); checked every 30 seconds only while Home is the tab in view and the window is visible
- **Agent learnings**: what agents recently wrote into each open vault's knowledge, and the memories they saved, newest first. A memory row shows its text, the agent, the vault (when several are open) and when, with **Undo**: it deletes a new memory or gives an edited one its previous text back, and refuses when the memory changed since the card showed it. Memories a person saved are not listed, and a team memory an agent wrote that nobody has kept yet is marked "Waiting for review". The card reads the opened text from the main process; the window never receives a sealed memory value or a key
- **With no entries in any open vault**: "Welcome to Conduit" with Start a chat, New Entry and Quick Connect
- **Customize**: show or hide each section, set the password and backup age warnings, and clear the connection history of every open vault (the confirm names them); saved per device. With every section hidden, Home says how to show them again
- **Connection history**: kept on this device only, outside the vault file, per vault; stores entry ids, protocol, times and outcome (no hosts or credentials); 90 days and at most 5,000 connections per vault. The file is readable by your user only (macOS and Linux), and a damaged file is set aside and started fresh
- Changing only an entry's username also counts as a password change for the password age warning

### Folder View
- Right-click a folder > "View Info", or pick a folder in the Home search, to open it as a tab
- Searchable list of every entry in the folder and its sub-folders, sorted by name, type, last connection or status
- **Open all** opens the folder's SSH, RDP, VNC and web entries (asks first when there are more than 5)
- **Is it up?** per row, or **Check all** (up to 50 entries, four at a time); results stay until the vault locks and show in entry info too, and are dropped when the entry's host or port changes
- Same width as Home, with the same type tiles in the same order
- Open all stops when you close the folder view or the vault locks

### Entry Dashboard
- Detail view of an entry, opened with "View Info" (host, username, password, domain, tags, notes)
- Copy buttons for username, password, and host
- Open in external app: launch connections in system default applications
  - Web → system browser
  - SSH → default SSH client (Terminal.app on macOS)
  - VNC → default VNC viewer (Screen Sharing on macOS)
  - RDP → generates temp `.rdp` file with connection settings, opens in default RDP client
- Quick edit button to open entry edit dialog directly from dashboard
- Favorite toggle in header
- Two-column layout: details on left, markdown notes on right (when notes exist)
- **Selectable text**: Detail values (host, username) and markdown notes are highlightable and copyable via text selection; saved passwords are copied with their Copy button
- **Secret copy button**: a `!!secret!!` the user is typing shows blurred with a reveal and copy button in the preview; saved ones are secret chips
- The header names the entry type as SSH, RDP, VNC, Web, Command, Document or Credential
- **Is it up?**: checks a direct TCP connection from this device to the entry's host and port (3 second timeout, no proxy) and shows the answer time ("under 1 ms" for a very fast answer) or why it failed; a name lookup that hangs holds its check slot until it returns, so it cannot pile up
- **Recent connections**: the last 20 connections to the entry from this device, with result, and how long it stayed connected
- **View Info tab**: Right-click any entry → "View Info" to open the dashboard as a persistent tab alongside active sessions (no status dot on the tab; the same for Home and folder view tabs)
  - Access notes, credentials, TOTP codes, and connection details even while sessions are open
  - Also available from the session tab right-click menu ("View Info")
  - Deduplicates: only one info tab per entry, re-selecting activates the existing tab
  - "Open Session" button in the info tab creates a real session as a separate tab

### Context Menus
- Theme-aware custom context menus
- SVG icon support
- **Look**: 8px-radius panels sized to the longest label, 24px rows, section headers without capitals, icons from the active icon pack; items, order and submenus are unchanged
- Hardened rendering: labels are escaped, selection is by item index, and icons pass an SVG allowlist
- Keyboard navigation (arrow keys, Home, End, Enter, Escape)
- Keyboard shortcut hints
- Smart screen-bounds positioning
- **Linked credential support in context menus**: Copy Username, Copy Password, and Auto-type work with linked credentials — entries using a credential reference are treated the same as entries with inline credentials
- **Auto-type credentials**: Right-click entry → "Auto-type" submenu to type credentials
  - Type Username, Type Password, or **Username → Tab → Password** (combined sequence)
  - Combined mode types username, sends Tab keystroke, then types password in one action
  - The main process reads the login and does the typing (and the copying, for Copy Password), so the password never passes through the window
  - **In-session typing**: Types into the active Conduit session (RDP, SSH, VNC, Web, Local Shell) with 2-second delay
  - **Global typing**: When no active session, types into any focused external application (browser, terminal, etc.) with 3-second delay
  - OS-level keystroke simulation: AppleScript on macOS, Win32 SendInput via koffi FFI on Windows (Unicode KEYEVENTF_UNICODE for full character support regardless of keyboard layout)
  - macOS Accessibility permission: auto-prompts and adds Conduit to the Accessibility list on first use; opens System Settings as fallback
  - Always available in context menu (no longer requires an active session)

---

## Menus

The menu follows what is happening: it is built again when the open vaults, the signed-in account, the sessions you opened, the waiting questions or the panes shown change. Menu items use sentence case, like every label in the app. Items with nothing to act on are off: Lock all vaults with no vault open, New entry, New folder, Export and Import with no unlocked vault, Sign out when nobody is signed in, Close my sessions with none of your own.

### App menu (macOS)
- About Conduit, Check for updates (or Restart to update), Settings, Hide, Quit. Settings is listed here only on macOS; on Windows and Linux it is in File

### File
- New chat, New local terminal, Quick Connect
- New vault, Open vault, New entry, New folder
- Export; Import > From a Conduit export... or From Remote Desktop Manager...
- Close tab, Close window
- Lock all vaults warns first when chats use the vaults: one question names every chat it will pause, once, with its sessions, and offers "Lock and pause N chats" or Cancel. After it the window stays in the app: every vault shows as a locked row in the Vaults pane and the chats stay listed. Rename, Change Password, Close and Remove are on each vault's menu in the Vaults panel
- Sign out asks "Sign out of Conduit?" like the footer's button; Settings and Quit on Windows and Linux

### Edit
- Undo, Redo, Cut, Copy, Paste, Select All

### View
- Home, Show or hide chats, Show or hide vaults (the label says which), Needs you (with the count), Scheduled chats, Knowledge, Split right, Split down (Reload, Dev Tools, Zoom and Fullscreen in development builds)

### Tools
- Password generator
- SSH key generator
- Agent activity (Cmd/Ctrl+Shift+A): opens the agent activity log as a tab (see MCP Server, Safety & Controls)
- Close my sessions: closes only the sessions you opened yourself, after asking; sessions of chats and external agents stay open

### Window
- Next chat, Previous chat, Next tab, Previous tab; Minimize, Zoom, Front (macOS)

### Help
- Conduit help, Getting started, What's New, Keyboard shortcuts
- Submit a bug: pre-filled system info, optional log file attachment, up to 5 screenshot attachments (5 MB each, png/jpg/gif/webp), sent to the server and emailed to support
- Submit feedback: a short suggestion or feature request form
- About and Check for updates (Windows and Linux)

### System Tray
- **Close to tray/dock**: Clicking the close button (red X on macOS, X on Windows) hides the window instead of quitting: the app stays running in the menu bar or system tray. Untrusted vaults lock and their sessions close on hide; trusted vaults stay open with their sessions (see Trusted Vaults). Reopening from the dock, tray, or a second-instance launch asks to unlock the vaults that locked, except that a vault set to unlock automatically opens again by itself when it had opened automatically and was not locked before the window closed. Cmd+Q, the Dock's Quit, the app menu's Quit and the tray's Quit fully exit the app; when chats are running or sessions are open they first ask "Quit Conduit?" with the tray's words ("Stops 2 running chats and closes 3 sessions."), and with nothing running they quit at once. An update restart and a log out or shutdown are never asked.
- **Running from the tray (macOS, Windows and Linux)**: chats keep running with the window closed, in trusted vaults (see Trusted Vaults). The Dock icon (macOS), the taskbar button (Windows) and the launcher (Linux where it shows counts) show the number of questions waiting on you too, up to 9+. The menu bar icon shows the count of questions waiting on you (on Windows and Linux the count is in the icon's tooltip). Its menu lists only what is happening now: a **Needs you** section with each waiting question (the chat, or the external agent, and what it wants) and a **Working now** section with each chat working and how many sessions it has open; clicking a row opens the window on that chat (a question from an external agent opens Needs you). Below them: how many vaults are open (and how many locked), Show Conduit, New chat, Credential Picker, a **Start at login** checkbox, and **Quit Conduit**, which says what it will stop ("Stops 2 running chats and closes 3 sessions."). Windows and Linux menus have no section headers or second lines, so there the headers are plain lines, a row reads "<chat>: <detail>" and what Quit stops is the line above it. On Windows a left click shows the window and a right click opens the menu. Start at login uses the system login item on macOS and Windows and an entry in the desktop's autostart folder (`~/.config/autostart`) on Linux. On a Linux desktop that shows no tray icons (no status notifier host, for example GNOME without the AppIndicator extension), closing the window minimises it instead of hiding it, so it stays in the window list; vaults lock the same way
- **Desktop notifications**: when an agent's question waits and the window is closed or not in front, a notification "<chat> needs your OK" says what it wants and in which vault. A normal question offers Allow once, Deny and Open chat (Open Conduit for an external agent); an always-ask question, or one whose action is too long to show in the notification, offers only "Open to answer", which opens its chat (a long one says the rest is in Conduit). The notification goes away once the question is answered anywhere. Nothing is approved or denied for lack of a window: the question waits until answered. Linux notifications have no buttons, so there a click opens the chat
- **Notifications**: Settings, Chats and agents, Notifications has three switches in the phone's words: Your agent needs you (on by default; the question and unlock notices; off shows none, and the tray icon still counts what waits), Your agent replied (off by default; a chat you wrote to from this computer finished its reply while the window is not in front; shows the chat name and the start of the reply) and Your agent is done (off by default; a scheduled run finished; shows its name and how it ended). A click opens the chat. Nothing shows while the window is in front
- **Message actions**: your messages and finished replies have a "..." menu, also on right-click: Copy and Rewind to here on your messages (Rewind shows off with the reason when it can't run: "Wait for the reply to finish" or "This chat no longer runs here, so it can't go back."), Copy reply (as markdown) on a reply. Code blocks have a Copy button. A one-time tip says "Rewind a chat. Use the ... on one of your messages to go back to before it."
- **Chat header menu**: a "..." in the chat header holds Rename, Pin, Archive and Delete (after a confirmation). It is off until the chat has a message. Right-clicking a chat row opens the same menu as its "..." button (a terminal chat offers End terminal chat)
- **Chat icons**: the desktop and the phone draw each chat concept with the same shape (Thinking a brain, Needs you a raised hand, Paused a pause circle, Rewind a clock turning back, New chat a pencil on a square, Can reach the vault mark); the table is in `docs/REMOTE_LINK.md`, Chat icons
- **Credential Picker**: Tray popup window for quick credential access without opening the full app
  - Global shortcut: Cmd/Ctrl+Shift+Space (also available from tray context menu)
  - Lists the logins of every unlocked vault, each with its vault's name; the search matches the vault name too. It asks to unlock only when no vault is open
  - Search and filter credentials with keyboard navigation (arrow keys + Enter)
  - Detail view with copy buttons for username, password, TOTP code, domain, and private key
  - Copy confirmations and errors show as toasts over the picker, in an overlay window of its own
  - TOTP countdown ring with auto-refresh and visual low-time warning
  - Vault unlock support: password prompt (personal vault) or auto-unlock (team vault)
  - Works independently of main window (app can be in tray-only mode)
  - Frameless, always-on-top popup positioned near tray icon
  - Closes on blur (click outside), Escape key, or X button

---

## Auto-Update
- electron-updater integration
- Background update checks
- Non-blocking update notification in UI
- **Real-time download progress**: Progress bar with percentage, transferred/total bytes, and speed during update download; shown in both main window and overlay notification
- Silent install on next restart
- Graceful install failure fallback: if `quitAndInstall()` fails (e.g., ad-hoc signed builds), auto-opens the website download page and transitions UI to error state with "Download from Website" button
- **Help > What's New** opens the release history. The single public 1.0.0 entry includes the light and dark demos from the beta.
- **What's New in-app links**: Release note highlights support `[label](conduit://settings/<tab>)` syntax to link directly to settings tabs (e.g., promote mobile app download from release notes)
- **Beta update channel** (see `docs/BETA_CHANNEL.md`): Settings > General > Updates shows the current version, a "Get beta updates" switch that takes effect at once, and a Check for updates button
  - Beta builds carry a `-beta.N` version and are GitHub pre-releases. They use the normal production account and data
  - A beta build turns beta updates on by itself until the user changes the switch. Turning it off never downgrades: the app moves to the next regular release when it comes out
  - Beta builds show a small Beta pill in the title bar (the chat list or rail header when one is shown, the first tab row otherwise) and the About dialog; clicking it opens Send Feedback
  - The published 1.0.0-beta.1 build carries its own copy of the 1.0.0 entry under the beta version. Other betas skip it unless explicitly listed.

---

## Password Generator
- Configurable length and character sets
- Accessible from Tools menu (Cmd+G) or credential forms

---

## SSH Key Generator
- Key types: Ed25519 (recommended), RSA (2048/4096 bits), ECDSA (P-256/P-384/P-521)
- Optional passphrase encryption (AES-256-CBC) with confirmation
- Optional comment field for key identification
- OpenSSH-format public key output (ready for `authorized_keys`)
- PEM-format private key output
- SHA-256 fingerprint display
- Copy public/private key to clipboard
- "Use Private Key" to insert directly into credential forms
- Inline generate button next to Private Key fields (entry dialogs + credential manager)
- Standalone mode via app menu

---

## macOS Local Network Permission
macOS 15+ gates LAN access behind a privacy permission that is only evaluated when the app touches the local network, and the consent alert is only ever offered once per app identity. Without an early request, a fresh install or an update can leave the app silently unable to reach any LAN device.

- **Requested on every launch**: connects a UDP socket to each link-local IPv6 address and each LAN IPv4 address at startup (Apple TN3179's documented way to raise the alert), so the permission decision happens during startup rather than mid-connection
- **Re-asked during the settle window**: if the first probe is still denied, the same trigger runs again every 3 seconds for up to 60 seconds so an alert that fired before the window was frontmost is not missed
- **Denial detection**: sends a Bonjour query to the mDNS multicast group; macOS blocks that send when the permission is missing, which distinguishes a blocked app from an offline host (both otherwise surface as `EHOSTUNREACH`)
- **Settle window**: keeps re-probing for 60 seconds so an alert the user is still reading is not reported as a denial
- **Persistent toast on denial**: explains that macOS is blocking LAN access, names the app that must be toggled (Conduit when packaged, Conduit Dev for `npm run dev:electron`), with an "Open Settings" button that opens Privacy & Security (macOS exposes no URL anchor for the Local Network sub-pane)
- **Connection error screens**: show the same guidance when a session fails while the permission is denied, instead of the misleading "check network connectivity" message
- **Unique identity per build**: packaged Conduit and the npm Electron.app used in dev each get their own bundle id and a rewritten Mach-O `LC_UUID`, so they do not collide with stock Electron or with each other. Dev stamping runs from `postinstall` / `npm run stamp:electron` and signs the main executable with an Apple Development identity when one is in the keychain
- Interface names are read from the system, never hardcoded; tunnel interfaces (VPN/utun) are excluded from the "is there a LAN" check
- No-ops entirely on Windows and Linux

### Shell and Settings polish (1.0)
- **Settings dialog**: the body is 70 percent of the window height, between 500px and 720px. A tab with nothing to save (Memory, Security, Sync, Backup, Phone, Team, Account) ends with one Done button. The Sessions group opens like Vaults; Agent activity is the last section of Chats and agents, and VNC has no page until it has a setting (old links to either open the page that holds them now); Save and Cancel come back as soon as any setting changed. Cancel or Escape after edits asks "Discard your changes?"
- **Sign out**: from the Vaults panel and from Settings, Account, one dialog asks "Sign out of Conduit?", says open vaults lock, agents lose access and chats that use those vaults pause, with "Sign out" and "Stay signed in"
- **Plan notes**: a Pro feature on Free shows a "Pro and Team" pill beside its title, its action off and one plain line, with no price or buy button. The plan is called Team
- **Toasts**: the stack sits 48px above the bottom edge so it covers no footer row, and moves to the bottom-left while any dialog is open so it never covers the dialog's buttons; a toast's timer waits while the window is not in front and gives at least 2 seconds after it returns; light mode toasts have a thin ring
- **Sessions settings**: on and off settings are switches, each tab opens with a heading, and "Ignore certificate errors" carries a warning line
- **Terminal font**: the preview shows icon glyphs only when a font is chosen; the AI tab's size is "Agent terminal font size"
