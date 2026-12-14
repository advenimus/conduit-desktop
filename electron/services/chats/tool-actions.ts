// What a Conduit tool call does, in plain words, for a question in the chat and the rewind confirm step.
// Pure, so the desktop's chat and the host's answers to a paired phone read the same words.

/** 'terminal_execute' becomes 'Terminal execute'; 'kb_write' becomes 'Knowledge write'. */
export function toolLabel(tool: string): string {
  const words = tool.replace(/^kb_/, 'knowledge_').replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The action, and how its asset joins it: 'on' a session, or as the thing acted on. */
type Action = readonly [phrase: string, join: 'on' | 'object'];

const ACTIONS: Readonly<Record<string, Action>> = {
  terminal_execute: ['Run a command', 'on'],
  terminal_read_pane: ['Read the terminal', 'on'],
  terminal_send_keys: ['Type keys', 'on'],
  local_shell_create: ['Open a local shell', 'on'],
  rdp_screenshot: ['Take a screenshot', 'on'],
  rdp_click: ['Click', 'on'],
  rdp_type: ['Type text', 'on'],
  rdp_send_key: ['Press a key', 'on'],
  rdp_mouse_move: ['Move the mouse', 'on'],
  rdp_mouse_drag: ['Drag the mouse', 'on'],
  rdp_mouse_scroll: ['Scroll', 'on'],
  rdp_resize: ['Resize the screen', 'on'],
  rdp_get_dimensions: ['Read the screen size', 'on'],
  vnc_screenshot: ['Take a screenshot', 'on'],
  vnc_click: ['Click', 'on'],
  vnc_type: ['Type text', 'on'],
  vnc_send_key: ['Press a key', 'on'],
  vnc_mouse_move: ['Move the mouse', 'on'],
  vnc_mouse_drag: ['Drag the mouse', 'on'],
  vnc_mouse_scroll: ['Scroll', 'on'],
  vnc_get_dimensions: ['Read the screen size', 'on'],
  website_screenshot: ['Take a screenshot', 'on'],
  website_read_content: ['Read the page', 'on'],
  website_navigate: ['Go to an address', 'on'],
  website_click: ['Click', 'on'],
  website_type: ['Type text', 'on'],
  website_send_key: ['Press a key', 'on'],
  website_mouse_move: ['Move the mouse', 'on'],
  website_mouse_drag: ['Drag the mouse', 'on'],
  website_mouse_scroll: ['Scroll', 'on'],
  website_get_dimensions: ['Read the page size', 'on'],
  website_click_element: ['Click a page element', 'on'],
  website_fill_input: ['Fill in a field', 'on'],
  website_get_elements: ['List the page elements', 'on'],
  website_execute_js: ['Run a script in the page', 'on'],
  website_list_tabs: ['List the tabs', 'on'],
  website_create_tab: ['Open a tab', 'on'],
  website_close_tab: ['Close a tab', 'on'],
  website_switch_tab: ['Switch tabs', 'on'],
  website_go_back: ['Go back', 'on'],
  website_go_forward: ['Go forward', 'on'],
  website_reload: ['Reload the page', 'on'],
  connection_list: ['List open sessions and saved assets', 'on'],
  connection_open: ['Open a connection', 'object'],
  connection_open_entry: ['Open a session to', 'object'],
  connection_close: ['Close the session', 'object'],
  credential_list: ['List credentials', 'on'],
  credential_create: ['Create a credential', 'on'],
  credential_read: ['Read the credential', 'object'],
  credential_delete: ['Delete the credential', 'object'],
  secret_create: ['Create a secret on', 'object'],
  secret_rotate: ['Change a secret', 'on'],
  secret_commit: ['Save a changed secret', 'on'],
  secret_discard: ['Drop a changed secret', 'on'],
  secret_capture: ['Save a new secret on', 'object'],
  secret_reveal: ['Show a secret', 'on'],
  entry_info: ['Read', 'object'],
  document_read: ['Read the document', 'object'],
  entry_update_notes: ['Replace the notes of', 'object'],
  entry_edit_notes: ['Edit the notes of', 'object'],
  document_create: ['Create a document', 'on'],
  document_update: ['Change the document', 'object'],
  entry_list: ['List entries', 'on'],
  entry_search: ['Search entries', 'on'],
  ssh_key_generate: ['Create an SSH key', 'on'],
  command_execute: ['Run the saved command', 'object'],
  kb_context: ['Read the knowledge base of', 'object'],
  kb_search: ['Search the knowledge base', 'on'],
  kb_read: ['Read an article', 'on'],
  kb_write: ['Write an article', 'on'],
  kb_log: ['Add to the log of', 'object'],
  kb_verify: ['Mark an article checked', 'on'],
  kb_archive: ['Archive an article', 'on'],
  kb_import_notes: ['Move notes into the knowledge base of', 'object'],
  kb_dismiss_migration: ['Skip moving the notes of', 'object'],
  memory_save: ['Save a memory', 'on'],
  memory_forget: ['Forget a memory', 'on'],
  memory_list: ['List memories', 'on'],
  memory_tidy: ['Tidy memories', 'on'],
  scheduled_chat_list: ['List scheduled chats', 'on'],
  scheduled_chat_create: ['Set up a scheduled chat', 'on'],
  scheduled_chat_update: ['Change the scheduled chat', 'object'],
  scheduled_chat_delete: ['Delete the scheduled chat', 'object'],
};

/** The action on its asset, for example 'Run a command on web-01'. */
export function toolActionText(tool: string, target: string | null): string {
  const [phrase, join] = ACTIONS[tool] ?? [`Use ${toolLabel(tool).toLowerCase()}`, 'on'];
  if (!target) return phrase.replace(/ (to|of|on)$/, '');
  return join === 'on' ? `${phrase} on ${target}` : `${phrase} ${target}`;
}

/** The question's title: the action on its asset, for example 'Run a command on web-01?'. */
export function toolQuestionTitle(tool: string, target: string | null): string {
  return `${toolActionText(tool, target)}?`;
}
