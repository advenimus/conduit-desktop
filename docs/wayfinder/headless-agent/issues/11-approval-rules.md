# Approval rules

Type: grilling
Status: resolved
Blocked by: 02, 03, 20

## Question

Each chat has an approval mode: ask for everything / auto-allow reads, ask for changes / full auto. Deleting entries and revealing passwords always ask.

- Sort all 75 MCP tools (see `mcp/src/tools/`) into risk classes (for example read, session control, change, delete, secret) and say what each approval mode does with each class.
- Fix the full always-ask list. Decide whether anything else joins deleting entries and revealing passwords (for example running commands, sending keystrokes to a session, sharing).
- Define what an approval request looks like and how it times out on the desktop with a window, with no window open (tray only), and on the phone. Who wins if both answer?
- Terminal-fallback chats: how approvals and trusted-vault access work when the agent runs in a terminal pane without structured approvals.
- Decide whether "always allow this" exists, and at what scope (this call, this chat, this asset).

Use the findings of Claude Agent SDK fit and Codex integration path for what each provider can actually enforce.

- Apply the rule from Secret references bypass reveal approval: typing a secret anywhere other than its own asset (or an asset set to use that credential, or a web page matching the saved site) is an always-ask action in every approval mode, including Full auto. Decide how the prompt looks with no window and on the remote.
- Inherited from Multi-vault model: every MCP tool needs a vault parameter or a vault-qualified entry id, so the risk classes must account for which vault a call targets (see `issues/10-multi-vault-model.md`, Carried to other tickets).

## Answer

Resolved 2026-12-02. The user settled all 13 judgment calls (see "Calls settled by the user"). Every class below is final.

### Decided by the user on 2026-12-02

1. In "Ask for changes" mode: looking is free, acting asks. Free: listing and searching entries, reading notes and documents, screenshots, reading a terminal or web page, opening a session to an asset. Asks: running commands, typing, clicking, changing or creating entries. Always-ask in every mode (including Full auto): deleting entries, revealing a secret, typing a secret outside its own asset (see ticket 20).
2. Approval prompt choices: Once / This asset in this chat / Deny (with an optional note telling the agent why). "This asset in this chat" allows that kind of action on that asset for the rest of the chat. Always-ask actions only ever offer Once or Deny.
3. No window open: a desktop notification and tray badge, plus a push to paired remotes. First answer wins. The chat pauses and waits as long as needed, marked "needs you" in the chat list. Nothing is ever approved or denied by timing out.
4. A new chat starts in the last used approval mode, including Full auto. The user chose this over the recommended "Ask for changes" default. Recorded as chosen.
5. From a remote: the user can approve anything. Normal approvals are one tap. Always-ask actions need Face ID for each one.
6. Terminal fallback chats are treated as external agents: Conduit still checks every tool call and shows its own approval pop-up when needed, just not inside the chat text.
7. Modes are per chat: Ask (every action needs the user's OK), Ask for changes, Full auto (acts freely except always-ask actions).

### Facts from research

- The Claude SDK `canUseTool` callback can wait with no limit while the app is open. A pending approval surviving an app quit is limited: it dies with the app.
- Codex approvals arrive through the app-server as elicitation requests (`mcpServer/elicitation/request`) with no timeout in the source. They die if the child process dies.
- Conduit's MCP tools carry no read-only hints (annotations) today. The only category map is `mcp/src/tool-categories.ts`, which has no delete or always-ask category.
- Today the only approval prompt is the reveal dialog, and it auto-denies when no window is open (and after one minute).
- `ssh_key_generate` says "REQUIRES USER APPROVAL" in its tool text, but no such prompt exists today.

### What each mode does with each class

Final. In Ask mode, Look tools ask too (call 13).

| Class | Ask | Ask for changes | Full auto |
|---|---|---|---|
| Look | asks | free | free |
| Act | asks | asks | free |
| Always-ask | asks, Once or Deny only | asks, Once or Deny only | asks, Once or Deny only |

### Rules that depend on the call's details

Follow directly from decisions 1 and 2 above and ticket 20.

- `connection_close` and `website_close_tab` are Look when the chat closes its own session or tab, and Act for a manual session, another chat's session, or one under take over.
- `credential_read` is Look, but with `reveal: true` it is an always-ask action (revealing a secret).
- Any tool that takes a secret reference is an always-ask action when the destination is not the secret's own asset (or an asset set to use that credential, or a web page matching the saved site). These tools are `terminal_execute`, `terminal_send_keys`, `rdp_type`, `vnc_type`, `website_type`, `website_fill_input` and `connection_open` (its password field).
- Settled: the class of a tool does not change with the vault it targets. Every prompt names the vault, and "This asset in this chat" covers that asset in that vault only (vault-qualified ids come from ticket 10).

### Every tool, sorted

Final. 75 tools registered in `mcp/src/index.ts` from `mcp/src/tools/`.

| Tool | Area | Class | Reason |
|---|---|---|---|
| terminal_execute | Terminal | Act | Runs a command. |
| terminal_read_pane | Terminal | Look | Reads a terminal. |
| terminal_send_keys | Terminal | Act | Types into a session. |
| local_shell_create | Terminal | Act | Opens a shell on the user's own computer, not a vault asset. |
| rdp_screenshot | RDP | Look | Screenshot. |
| rdp_click | RDP | Act | Clicks. |
| rdp_type | RDP | Act | Types. |
| rdp_send_key | RDP | Act | Presses keys. |
| rdp_mouse_move | RDP | Act | Pointer input into the remote machine. |
| rdp_mouse_drag | RDP | Act | Drag can move or change things. |
| rdp_mouse_scroll | RDP | Act | Pointer input into the remote machine. |
| rdp_resize | RDP | Look | Changes only the display size. |
| rdp_get_dimensions | RDP | Look | Reads the screen size. |
| vnc_screenshot | VNC | Look | Screenshot. |
| vnc_click | VNC | Act | Clicks. |
| vnc_type | VNC | Act | Types. |
| vnc_send_key | VNC | Act | Presses keys. |
| vnc_mouse_move | VNC | Act | Pointer input into the remote machine. |
| vnc_mouse_drag | VNC | Act | Drag can move or change things. |
| vnc_mouse_scroll | VNC | Act | Pointer input into the remote machine. |
| vnc_get_dimensions | VNC | Look | Reads the screen size. |
| website_screenshot | Web | Look | Screenshot. |
| website_read_content | Web | Look | Reads a web page. |
| website_navigate | Web | Act | Loads an agent-chosen address. |
| website_click | Web | Act | Clicks. |
| website_type | Web | Act | Types. |
| website_send_key | Web | Act | Presses keys. |
| website_mouse_move | Web | Act | Pointer input into the page. |
| website_mouse_drag | Web | Act | Drag can move or change things. |
| website_mouse_scroll | Web | Act | Pointer input into the page. |
| website_get_dimensions | Web | Look | Reads the view size. |
| website_click_element | Web | Act | Clicks. |
| website_fill_input | Web | Act | Types into a field. |
| website_get_elements | Web | Look | Lists buttons and fields on the page. |
| website_execute_js | Web | Act | Runs any code in the page. Accepted risk: a page script could read a secret just typed into that page. |
| website_list_tabs | Web | Look | Lists tabs. |
| website_create_tab | Web | Act | Can load an agent-chosen address. |
| website_close_tab | Web | Look | Session control, same call as `connection_close`. Look for this chat's own tabs, Act otherwise. |
| website_switch_tab | Web | Look | Changes which tab is in view. |
| website_go_back | Web | Act | Loads another page. |
| website_go_forward | Web | Act | Loads another page. |
| website_reload | Web | Act | Can resend a form. |
| connection_list | Connection | Look | Lists sessions and assets. |
| connection_open | Connection | Act | Opens a session to a host the agent picked, not a saved asset. |
| connection_open_entry | Connection | Look | Opens a session to an asset (decision 1). |
| connection_close | Connection | Look | Ends a session. Look for this chat's own sessions, Act otherwise. |
| credential_list | Credential | Look | Lists credentials, no secrets. |
| credential_create | Credential | Act | Creates an entry. |
| credential_read | Credential | Look | Metadata and refs only; `reveal: true` is always-ask. |
| credential_delete | Credential | Always-ask | Deletes an entry (a credential is an entry). |
| secret_create | Secret | Act | Adds a secret to an entry. |
| secret_rotate | Secret | Act | Stages a new value on an entry. |
| secret_commit | Secret | Act | Replaces a secret's value. |
| secret_discard | Secret | Act | Changes an entry (drops the staged value). |
| secret_capture | Secret | Act | Creates a secret from a session. |
| secret_reveal | Secret | Always-ask | Reveals a secret (decision 1). |
| entry_info | Entry | Look | Reads an entry and its notes. |
| document_read | Entry | Look | Reads a document. |
| entry_update_notes | Entry | Act | Changes an entry (replaces all notes). |
| entry_edit_notes | Entry | Act | Changes an entry. |
| document_create | Entry | Act | Creates an entry. |
| document_update | Entry | Act | Changes an entry (can replace a whole document). |
| entry_list | Entry | Look | Lists entries. |
| entry_search | Entry | Look | Searches entries. |
| ssh_key_generate | Entry | Act | Creates a credential entry; the private key is never shown. |
| command_execute | Command | Act | Runs a saved command. |
| kb_context | Knowledge | Look | Lists articles. |
| kb_search | Knowledge | Look | Searches articles. |
| kb_read | Knowledge | Look | Reads an article. |
| kb_write | Knowledge | Look | The agent's own notes, with revisions the user can undo. Free. |
| kb_log | Knowledge | Look | Adds one line to the asset's change log. |
| kb_verify | Knowledge | Look | Stamps an article checked or needs review. |
| kb_archive | Knowledge | Look | Archives an article; only the user can delete one. |
| kb_import_notes | Knowledge | Act | Can replace an entry's notes. |
| kb_dismiss_migration | Knowledge | Look | Only hides a suggestion. |

Counts: Look 30, Act 43, Always-ask 2 (total 75). Always-ask tools: `credential_delete` and `secret_reveal`. The always-ask rules that depend on call details (revealing with `credential_read`, secret references outside their own asset) add to that list at run time.

Two tools are conditional. `connection_close` and `website_close_tab` count as Look but become Act when they touch a session or tab the chat did not open.

### Calls settled by the user

All 13 answered on 2026-12-02.

- Accepted as recommended: 1 (`connection_open` Act, `connection_open_entry` Look), 2 (`local_shell_create` Act), 3 (close tools Look for the chat's own, Act otherwise), 4 (`rdp_resize` Look), 8 (`credential_create` and the five secret tools Act), 9 (`ssh_key_generate` Act), 11 (`credential_delete` Always-ask), 12 (`document_update` and `entry_update_notes` Act), 13 (Look tools ask in Ask mode).
- 5: mouse move and scroll on RDP, VNC and web ask, so Act.
- 6: website navigate, create tab, back, forward and reload ask, so Act.
- 7: `website_execute_js` is a normal action, so Act. It asks in Ask for changes, can be allowed per asset in the chat, and is free in Full auto. The recommendation was Always-ask. See "Accepted risks".
- 10: knowledge base notes (`kb_write`, `kb_log`, `kb_verify`, `kb_archive`, `kb_dismiss_migration`) are free, so Look. `kb_import_notes` stays Act.

### Accepted risks

- `website_execute_js` is a normal action. A script the agent runs in a web page could read a secret Conduit just typed into that same page. This weakens the promise in ticket 20 that a secret goes only where it belongs. The user chose this over Always-ask.
- A new chat starts in the last used approval mode, including Full auto (decision 4 above). A chat can therefore begin with no prompts except the always-ask actions.

### Carried to other tickets

- Prompt design on the desktop and the remote: Desktop chat-first layout (16) and iOS Chats area (17).
- Pending approvals surviving an app quit or a provider process crash: Chat data and session ownership (12).
- Unattended runs: Scheduled chats (15).
- Tests: Test strategy (19).

### Addendum from Scheduled chats

The always-ask set now also includes "create or change a scheduled chat" (see `issues/15-scheduled-chats.md`, Answer).

### Addendum from iOS Chats area

When Face ID fails or is not set up, the phone's passcode also approves always-ask actions from a remote, which loosens decision 5 (accepted risk, see `issues/17-ios-chats-area.md`, Answer).
