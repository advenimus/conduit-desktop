# Agent panel removal

Branch `build/agent-panel-removal`. The right-hand panel that ran Claude Code or Codex in an embedded terminal is gone.

## What the panel could do that chats cannot

- Run up to three agents stacked in one panel, each with its own engine, resized by dragging. A terminal chat is one program per chat. Several can be open in the chat list, but not stacked in view.
- Per-pane font size with Cmd/Ctrl plus, minus and 0. Terminal chats follow the one "Agent terminal font size" setting. The keys now only zoom the whole app, and only in dev builds.
- A Cmd/Ctrl+Shift+A shortcut that started a new agent. Chats start from the chat list's New chat.
- A first-launch engine picker and a "Default engine" setting. A new chat starts on the provider used last, and Settings, AI lists both providers with their install state ("Providers on this computer").
- A header model button and a "switch engine for this session" menu. Chats pick their provider and model in their own header.
- A one-time toast for users whose saved default agent was a removed one (Gemini, Grok and the others). It said new agents open in Claude Code. The notice and its setting are gone.
- The old non-terminal chat inside the panel (slash commands `/model`, `/clear`, `/cost`, `/help`, edit and retry of messages, token counts). It could not be reached: the panel always ran in terminal mode. Native chats have their own versions of these.

Running the full CLI with its own slash commands and its own login step is still possible: it is the terminal chat (`TerminalChatView`). Nothing was lost there.

## Not found

There was no pop-out window and no menu item for the panel in this tree. `electron/main.ts` has no panel window code, and the application menu has no panel entry. The only main-process pieces were IPC handlers and one zoom-key relay.

## Removed

- Renderer: `ChatPanel`, `AgentPane`, `AgentPaneStack`, `PaneEngineSwitcher`, `EngineMenuItems`, `EnginePicker`, `EngineChatView`, `ModelPicker`, the message block renderers (only `TextBlock` stays, the chat view uses it), `agentPaneStore`, and the panel toggle, divider and width state in `App.tsx`.
- `aiStore` keeps only the plan capabilities. The conversation, model and engine state in it is gone, and the vault-lock calls to `resetConversationState` with it.
- `shellStore`: `rightPanelWidth`, `setRightPanelWidth`, `maxRightPanelWidth` (only the panel used them).
- Settings: `default_engine`, `engine_picker_completed`, `removed_agent_notice`, `cached_engine_models`. Old files load fine: `readSettings` drops the four keys (test: `electron/ipc/__tests__/settings-agent-panel-keys.test.ts`). The Settings, AI "AI panel" section is now "Terminal chats" and keeps the working directory, MCP setup and terminal font size.
- Main process: the `engine_*` IPC for sessions, messages, models and availability (nothing called them any more), the `EngineManager` and `CodexEngine` classes that served them, the `removed-agents` helper. Kept: `engine_get_mcp_launch`, `engine_get_socket_path`, `provider_status`, `engine_open_install_docs`. The MCP server path and its gate moved into `McpServerPath`. `appCodexChats` and `codexToolApproval` moved to `electron/services/ai/codex/app-codex-chats.ts`.
- Zoom keys: the main process used to hand every zoom key to the page so a focused agent pane could take it. It now zooms the app itself (dev only) and the page-side relay is gone.
- `useAgentTerminal` moved to `src/components/chat/`, because only `TerminalChatView` uses it. `TerminalView` lost the per-pane font props.
- The Cmd/Ctrl+Shift+A shortcut, `conduit:new-agent` and `conduit:ai-prompt` events. "Ask the agent" on the notes banner now copies the prompt and opens a new chat.
- CSS for the panel divider and header.
- Live harness: `capture-agent-panes.mjs`, the AI steps in the restyle, spacing, titlebar and ux-review scripts, geometry rule G8, and the smoke scenario `removed-default-agent` (replaced by `agent-panel-settings`).

## Left for the orchestrator

- `readme/ai-chat-panel.png` and the "Agent chats" section of `README.md` show the old panel. The text is updated; the picture needs a new screenshot.
- The restyle reference (`scripts/verify/fixtures/restyle/`, shots 18 and 19, three screens) still holds the old panel. The test now treats them as retired rather than editing the frozen files.
- `scripts/verify/ux-review/pick.mjs` still names three old screenshots of the panel.
- `docs/VISUAL_REDESIGN.md` still describes the panel's styling (historic spec).
- No release notes entry was added.
