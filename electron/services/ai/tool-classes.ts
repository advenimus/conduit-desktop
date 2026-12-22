/**
 * The class of every MCP tool: Look, Act or Always-ask, plus the rules that depend on the call.
 * This file exists twice, in mcp/src and electron/services/ai, because the MCP and main-process
 * builds cannot share a source file. A test keeps the two copies byte for byte equal: edit both.
 */

export type ToolClass = 'look' | 'act' | 'always-ask';

export const TOOL_CLASSES: Readonly<Record<string, ToolClass>> = Object.freeze({
  // Terminal
  terminal_execute: 'act',
  terminal_read_pane: 'look',
  terminal_send_keys: 'act',
  local_shell_create: 'act',

  // RDP
  rdp_screenshot: 'look',
  rdp_click: 'act',
  rdp_type: 'act',
  rdp_send_key: 'act',
  rdp_mouse_move: 'act',
  rdp_mouse_drag: 'act',
  rdp_mouse_scroll: 'act',
  rdp_resize: 'look',
  rdp_get_dimensions: 'look',

  // VNC
  vnc_screenshot: 'look',
  vnc_click: 'act',
  vnc_type: 'act',
  vnc_send_key: 'act',
  vnc_mouse_move: 'act',
  vnc_mouse_drag: 'act',
  vnc_mouse_scroll: 'act',
  vnc_get_dimensions: 'look',

  // Web
  website_screenshot: 'look',
  website_read_content: 'look',
  website_navigate: 'act',
  website_click: 'act',
  website_type: 'act',
  website_send_key: 'act',
  website_mouse_move: 'act',
  website_mouse_drag: 'act',
  website_mouse_scroll: 'act',
  website_get_dimensions: 'look',
  website_click_element: 'act',
  website_fill_input: 'act',
  website_get_elements: 'look',
  website_execute_js: 'act',
  website_list_tabs: 'look',
  website_create_tab: 'act',
  website_close_tab: 'look',
  website_switch_tab: 'look',
  website_go_back: 'act',
  website_go_forward: 'act',
  website_reload: 'act',

  // Connection
  connection_list: 'look',
  connection_open: 'act',
  connection_open_entry: 'look',
  connection_close: 'look',

  // Credential
  credential_list: 'look',
  credential_create: 'act',
  credential_read: 'look',
  credential_delete: 'always-ask',

  // Secret
  secret_create: 'act',
  secret_rotate: 'act',
  secret_commit: 'act',
  secret_discard: 'act',
  secret_capture: 'act',
  secret_reveal: 'always-ask',

  // Entry
  entry_info: 'look',
  document_read: 'look',
  entry_update_notes: 'act',
  entry_edit_notes: 'act',
  document_create: 'act',
  document_update: 'act',
  entry_list: 'look',
  entry_search: 'look',
  ssh_key_generate: 'act',

  // Command
  command_execute: 'act',

  // Knowledge
  kb_context: 'look',
  kb_search: 'look',
  kb_read: 'look',
  kb_write: 'look',
  kb_log: 'look',
  kb_verify: 'look',
  kb_archive: 'look',
  kb_import_notes: 'act',
  kb_dismiss_migration: 'look',

  // Memory: saves at once and the chat's note has Undo, like the knowledge tools
  memory_save: 'look',
  memory_forget: 'look',
  memory_list: 'look',
  memory_tidy: 'look',

  // Scheduled chats: the user sets them up in the app; an agent's change always asks
  scheduled_chat_list: 'look',
  scheduled_chat_create: 'always-ask',
  scheduled_chat_update: 'always-ask',
  scheduled_chat_delete: 'always-ask',
});

/** What only the caller knows about a call. */
export interface ToolCallFacts {
  /** The session or tab the call closes was opened by the same chat or agent. */
  readonly targetIsOwn?: boolean;
  /** The command the call runs is risky. The main process reads its text; the MCP process never knows. */
  readonly risky?: boolean;
}

const CLOSE_TOOLS: ReadonlySet<string> = new Set(['connection_close', 'website_close_tab']);

/** The class of one call. A tool missing from the table is always-ask. */
export function toolCallClass(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  facts: ToolCallFacts = {},
): ToolClass {
  if (!Object.hasOwn(TOOL_CLASSES, tool) || facts.risky === true) return 'always-ask';
  if (CLOSE_TOOLS.has(tool)) return facts.targetIsOwn === true ? 'look' : 'act';
  if (tool === 'credential_read' && args.reveal === true) return 'always-ask';
  return TOOL_CLASSES[tool];
}
