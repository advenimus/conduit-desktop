/**
 * The tool class of each request on the socket. The main process sees requests, not MCP tool
 * names, so each request takes the class of the MCP tool that sends it (tool-classes.ts). A tool
 * that sends several requests (a read, then the change) gets its own class from the strictest one.
 */

import { commandRisk, type RiskReason } from '../services/ai/command-risk.js';
import { toolCallClass, type ToolClass } from '../services/ai/tool-classes.js';
import type { CommandConfig } from '../services/command/executor.js';
import { EMPTY_LINE, afterPager, isEdited, isHidden, readingsOf, runOf, type TypedLine } from './typed-lines.js';

const REQUEST_TOOLS: Readonly<Record<string, string>> = Object.freeze({
  // Terminal
  TerminalExecute: 'terminal_execute',
  TerminalSendKeys: 'terminal_send_keys',
  TerminalWrite: 'terminal_send_keys',
  TerminalReadScreen: 'terminal_read_pane',
  TerminalReadBuffer: 'terminal_read_pane',
  LocalShellCreate: 'local_shell_create',

  // RDP
  RdpScreenshot: 'rdp_screenshot',
  RdpClick: 'rdp_click',
  RdpType: 'rdp_type',
  RdpSendKey: 'rdp_send_key',
  RdpMouseMove: 'rdp_mouse_move',
  RdpMouseDrag: 'rdp_mouse_drag',
  RdpMouseScroll: 'rdp_mouse_scroll',
  RdpResize: 'rdp_resize',
  RdpGetDimensions: 'rdp_get_dimensions',

  // VNC
  VncScreenshot: 'vnc_screenshot',
  VncClick: 'vnc_click',
  VncType: 'vnc_type',
  VncSendKey: 'vnc_send_key',
  VncMouseMove: 'vnc_mouse_move',
  VncMouseDrag: 'vnc_mouse_drag',
  VncMouseScroll: 'vnc_mouse_scroll',
  VncGetDimensions: 'vnc_get_dimensions',

  // Web. GetUrl and GetTitle are reads the screenshot, read and navigate tools add to their answer.
  WebSessionScreenshot: 'website_screenshot',
  WebSessionReadContent: 'website_read_content',
  WebSessionGetUrl: 'website_read_content',
  WebSessionGetTitle: 'website_read_content',
  WebSessionNavigate: 'website_navigate',
  WebSessionClick: 'website_click',
  WebSessionType: 'website_type',
  WebSessionSendKey: 'website_send_key',
  WebSessionMouseMove: 'website_mouse_move',
  WebSessionMouseDrag: 'website_mouse_drag',
  WebSessionMouseScroll: 'website_mouse_scroll',
  WebSessionGetDimensions: 'website_get_dimensions',
  WebSessionClickElement: 'website_click_element',
  WebSessionFillInput: 'website_fill_input',
  WebSessionGetElements: 'website_get_elements',
  WebSessionExecuteJs: 'website_execute_js',
  WebSessionGetTabs: 'website_list_tabs',
  WebSessionCreateTab: 'website_create_tab',
  WebSessionCloseTab: 'website_close_tab',
  WebSessionSwitchTab: 'website_switch_tab',
  WebSessionGoBack: 'website_go_back',
  WebSessionGoForward: 'website_go_forward',
  WebSessionReload: 'website_reload',
  // No MCP tool sends these two; they open a page the caller picked and end a session.
  WebSessionCreate: 'connection_open',
  WebSessionClose: 'connection_close',

  // Connection
  ConnectionList: 'connection_list',
  ConnectionOpen: 'connection_open',
  ConnectionOpenEntry: 'connection_open_entry',
  ConnectionClose: 'connection_close',

  // Credential (secret_reveal sends CredentialGet with reveal, so it is always-ask either way)
  CredentialList: 'credential_list',
  CredentialCreate: 'credential_create',
  CredentialGet: 'credential_read',
  CredentialDelete: 'credential_delete',

  // Secret
  SecretCreate: 'secret_create',
  SecretRotate: 'secret_rotate',
  SecretCommit: 'secret_commit',
  SecretDiscard: 'secret_discard',
  SecretCapture: 'secret_capture',

  // Entry
  EntryGetInfo: 'entry_info',
  EntryGetDocument: 'document_read',
  EntryUpdateNotes: 'entry_update_notes',
  DocumentCreate: 'document_create',
  DocumentUpdate: 'document_update',
  EntryList: 'entry_list',
  EntrySearch: 'entry_search',
  SshKeyGenerate: 'ssh_key_generate',

  // Command
  CommandExecute: 'command_execute',

  // Knowledge
  KbContext: 'kb_context',
  KbSearch: 'kb_search',
  KbRead: 'kb_read',
  KbWrite: 'kb_write',
  KbLog: 'kb_log',
  KbVerify: 'kb_verify',
  KbArchive: 'kb_archive',
  KbImportNotes: 'kb_import_notes',
  KbDismissMigration: 'kb_dismiss_migration',

  // Memory
  MemorySave: 'memory_save',
  MemoryForget: 'memory_forget',
  MemoryList: 'memory_list',
  MemoryTidy: 'memory_tidy',

  // Scheduled chats
  ScheduledChatList: 'scheduled_chat_list',
  ScheduledChatCreate: 'scheduled_chat_create',
  ScheduledChatUpdate: 'scheduled_chat_update',
  ScheduledChatDelete: 'scheduled_chat_delete',
});

/** The session a closing request ends, by its payload field. */
const CLOSED_SESSION_FIELD: Readonly<Record<string, string>> = Object.freeze({
  ConnectionClose: 'id',
  WebSessionClose: 'session_id',
  WebSessionCloseTab: 'session_id',
});

export interface RequestClassFacts {
  /** The session was opened by the same agent that sends the request. */
  isOwnSession(sessionId: string): boolean;
  /** The text of the saved command the request runs (savedCommandOf). Absent: it is classed without its text. */
  readonly savedCommand?: string | null;
  /** What was typed into its session and not sent yet (typed-lines.ts). Absent: nothing. */
  readonly typedBefore?: TypedLine;
}

/** The MCP tool a request belongs to; null for a request no tool sends. */
export function requestTool(type: string): string | null {
  return Object.hasOwn(REQUEST_TOOLS, type) ? REQUEST_TOOLS[type] : null;
}

/** Every request type a tool (or the app for one) sends. */
export function requestTypes(): readonly string[] {
  return Object.keys(REQUEST_TOOLS);
}

/** Requests that take a tool's class though no MCP tool sends them. */
const SENT_BY_NO_TOOL: ReadonlySet<string> = new Set(['WebSessionCreate', 'WebSessionClose']);

/** The request an MCP tool sends for its action: the first listed for it; null for a tool with none. */
export function toolRequest(tool: string): string | null {
  return Object.keys(REQUEST_TOOLS).find((type) => REQUEST_TOOLS[type] === tool && !SENT_BY_NO_TOOL.has(type)) ?? null;
}

function closesOwnSession(type: string, payload: Record<string, unknown>, facts: RequestClassFacts): boolean {
  const field = CLOSED_SESSION_FIELD[type];
  const sessionId = field ? payload[field] : undefined;
  return typeof sessionId === 'string' && sessionId.length > 0 && facts.isOwnSession(sessionId);
}

/** What a command entry runs: its command with its arguments, joined as the executor joins them. */
export function savedCommandText({ command, args }: Partial<Pick<CommandConfig, 'command' | 'args'>>): string | null {
  if (!command) return null;
  return args ? `${command} ${args}` : String(command);
}

interface EntryReader {
  getEntry(id: string): { readonly entry_type: string; readonly config?: Partial<CommandConfig> | null } | null;
}

/**
 * The text of the saved command a request runs, read from its entry in `vault`, the vault the request
 * reaches (null when it is locked). Null for any other request, and for an entry that cannot be read
 * or holds no command: the run says so itself.
 */
export function savedCommandOf(request: { type: string; payload?: Record<string, unknown> }, vault: unknown): string | null {
  const id = request.type === 'CommandExecute' ? request.payload?.entry_id : undefined;
  if (typeof id !== 'string') return null;
  try {
    const entry = (vault as EntryReader | null)?.getEntry(id);
    return entry?.entry_type === 'command' ? savedCommandText(entry.config ?? {}) : null;
  } catch {
    return null;
  }
}

/** Why the command a request runs always asks, and its whole text: an approval covers that text only. */
export interface RequestRisk {
  readonly reason: RiskReason;
  readonly text: string;
}

/** The result of a check, or `broken` when it breaks. */
export function checked<T>(check: () => T, broken: T): T {
  try {
    return check();
  } catch (err) {
    console.error('[command-risk] could not check a command, so it asks', { name: err instanceof Error ? err.name : 'Error' });
    return broken;
  }
}

/** The command's risk. A check that breaks counts as a risk, so the call asks rather than runs. */
export function riskReason(command: string, typed?: boolean, edited?: boolean): RiskReason | null {
  return checked<RiskReason | null>(() => commandRisk(command, typed, edited), 'not_checked');
}

/**
 * The risk in the command a request runs; null for a request that runs none, or a harmless one.
 * `savedCommand` is the text of the saved command it runs (savedCommandOf), `typedBefore` what was
 * typed into its session and not sent yet.
 */
export function requestRisk(
  request: { type: string; payload?: Record<string, unknown> },
  savedCommand: string | null,
  typedBefore: TypedLine = EMPTY_LINE,
): RequestRisk | null {
  const run: TypedLine | null = savedCommand === null ? runOf(request, typedBefore) : { text: savedCommand, refsAsTyped: true };
  if (run === null) return null;
  // The count is part of the text, so an approval ends when more is typed on a line too long to keep.
  if (run.over) return { reason: 'not_checked', text: `${run.text}${run.over}` };
  // The text keeps its refs, so an approval ends when a ref is swapped for another.
  const edited = isEdited(run);
  for (const text of readingsOf(run)) {
    const rest = run.typed ? afterPager(text) : null;
    const reason = riskReason(text, run.typed, edited) ?? (rest === null ? null : riskReason(rest, run.typed, edited));
    if (reason !== null) return { reason, text: run.text };
  }
  return isHidden(run) ? { reason: 'unreadable', text: run.text } : null;
}

/** The class of one request. A request no tool sends is always-ask, like an unknown tool. */
export function requestClass(
  request: { type: string; payload?: Record<string, unknown> },
  facts: RequestClassFacts,
): ToolClass {
  const tool = requestTool(request.type);
  if (tool === null) return 'always-ask';
  const payload = request.payload ?? {};
  return toolCallClass(tool, { reveal: payload.reveal }, {
    targetIsOwn: closesOwnSession(request.type, payload, facts),
    risky: requestRisk(request, facts.savedCommand ?? null, facts.typedBefore) !== null,
  });
}

/** The request's handler asks the user itself before it acts: a credential read that reveals the value. */
export function handlerAsksItself(request: { type: string; payload?: Record<string, unknown> }): boolean {
  return request.type === 'CredentialGet' && request.payload?.reveal === true;
}
