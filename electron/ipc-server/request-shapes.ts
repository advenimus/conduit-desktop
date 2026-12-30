/**
 * The shape of every request the socket takes, checked before anything else reads it. Each field a
 * request may carry has a declared kind (text with a length cap, a finite number in a range, a
 * whole number, a choice from a list, a flag, a list, a plain object); a field the shape does not
 * name is dropped, so every handler, guard and log line sees only checked values. A request that
 * does not fit is refused with INVALID_REQUEST, which the activity log records as refused.
 *
 * Nested objects (a scheduled chat's timing, a secret's generate options, imported articles) are
 * checked as plain objects of bounded size; their handlers parse their parts.
 */

import { errorResponse, type IpcResponse } from './ipc-response.js';

export const INVALID_REQUEST = 'INVALID_REQUEST';

type Spec =
  | { readonly kind: 'string'; readonly max: number; readonly nonEmpty?: boolean; readonly oneOf?: readonly string[] }
  | { readonly kind: 'number'; readonly min: number; readonly max: number; readonly int?: boolean }
  | { readonly kind: 'boolean' }
  | { readonly kind: 'array'; readonly of: Field; readonly max: number; readonly length?: number }
  | { readonly kind: 'object'; readonly maxChars: number }
  | { readonly kind: 'either'; readonly of: readonly Field[] }
  | { readonly kind: 'any' };

/** A field: its kind, and whether it may be left out or be null. */
export type Field = Spec & { readonly optional?: boolean; readonly nullable?: boolean };

type Shape = Readonly<Record<string, Field>>;

const str = (max: number, more: { nonEmpty?: boolean } = {}): Field => ({ kind: 'string', max, ...more });
const choice = (...oneOf: string[]): Field => ({ kind: 'string', max: 64, oneOf });
const num = (min: number, max: number): Field => ({ kind: 'number', min, max });
const int = (min: number, max: number): Field => ({ kind: 'number', min, max, int: true });
const bool: Field = { kind: 'boolean' };
const list = (of: Field, max: number): Field => ({ kind: 'array', of, max });
const obj = (maxChars: number): Field => ({ kind: 'object', maxChars });
const either = (...of: Field[]): Field => ({ kind: 'either', of });
const opt = (f: Field): Field => ({ ...f, optional: true });
const optNul = (f: Field): Field => ({ ...f, optional: true, nullable: true });

const ID = str(512, { nonEmpty: true });
/** An optional id, which agents often send as empty text for none; its handler decides what empty means. */
const OPT_ID = optNul(str(512));
const NAME = str(1_024);
const TEXT = str(1_000_000);
const LONG_TEXT = str(10_000_000);
/** Chromium's own longest address. */
const URL_TEXT = str(2 * 1024 * 1024);
const SELECTOR = str(8_192);
const TAGS = list(str(256), 500);
/** Coordinates and deltas in screenshot or viewport pixels. */
const COORD = num(-1_000_000, 1_000_000);
const PIXELS = int(1, 32_768);
/** JPEG quality as the image encoder takes it. */
const QUALITY = int(1, 100);
const BUTTON = choice('left', 'right', 'middle');
const KEY_ACTION = choice('press', 'down', 'up');
/** A key name or the character it types; a space is a key. */
const KEY = str(64, { nonEmpty: true });
const MODIFIERS = list(str(32), 16);
const BYTES = (max: number): Field => list(int(0, 255), max);
/** The vault a request names; its own parser (request-vault.ts) reads and refuses it. */
const VAULT: Field = { kind: 'any', optional: true, nullable: true };
/** A wait or count its handler clamps into its own range. */
const CLAMPED = optNul(num(-Number.MAX_VALUE, Number.MAX_VALUE));
/** The longest wait a Node timer keeps; a longer one fires at once. */
const TIMER_MS = num(0, 2_147_483_647);

const SESSION = { session_id: ID };
const CONNECTION = { connection_id: ID };

const WEB: Record<string, Shape> = {
  WebSessionCreate: { url: URL_TEXT, user_agent: optNul(str(1_024)) },
  WebSessionClose: SESSION,
  WebSessionNavigate: { ...SESSION, url: URL_TEXT, wait_until: opt(choice('load', 'domcontentloaded', 'networkidle')) },
  WebSessionGetUrl: SESSION,
  WebSessionGetTitle: SESSION,
  WebSessionScreenshot: { ...SESSION, full_page: optNul(bool), format: optNul(choice('png', 'jpeg')), quality: optNul(QUALITY), max_width: optNul(PIXELS) },
  WebSessionReadContent: { ...SESSION, selector: optNul(SELECTOR), format: optNul(choice('text', 'html', 'markdown')) },
  WebSessionClick: { ...SESSION, x: COORD, y: COORD, button: optNul(BUTTON), double_click: optNul(bool) },
  WebSessionType: { ...SESSION, text: TEXT, vault: VAULT },
  WebSessionSendKey: { ...SESSION, key: KEY, modifiers: optNul(MODIFIERS), action: optNul(KEY_ACTION) },
  WebSessionMouseMove: { ...SESSION, x: COORD, y: COORD },
  WebSessionMouseDrag: { ...SESSION, from_x: COORD, from_y: COORD, to_x: COORD, to_y: COORD, button: optNul(BUTTON) },
  WebSessionMouseScroll: { ...SESSION, x: COORD, y: COORD, delta_x: optNul(COORD), delta_y: optNul(COORD) },
  WebSessionGetDimensions: SESSION,
  WebSessionClickElement: { ...SESSION, selector: SELECTOR },
  WebSessionFillInput: { ...SESSION, selector: SELECTOR, value: TEXT, vault: VAULT },
  WebSessionGetElements: SESSION,
  WebSessionExecuteJs: { ...SESSION, code: TEXT },
  WebSessionCreateTab: { ...SESSION, url: optNul(URL_TEXT) },
  WebSessionCloseTab: { ...SESSION, tab_id: ID },
  WebSessionSwitchTab: { ...SESSION, tab_id: ID },
  WebSessionGetTabs: SESSION,
  WebSessionGoBack: SESSION,
  WebSessionGoForward: SESSION,
  WebSessionReload: SESSION,
};

const REMOTE_SCREEN = (kind: 'Rdp' | 'Vnc'): Record<string, Shape> => ({
  [`${kind}Click`]: { ...CONNECTION, x: COORD, y: COORD, button: optNul(BUTTON), double_click: optNul(bool) },
  [`${kind}SendKey`]: { ...CONNECTION, key: KEY, modifiers: optNul(MODIFIERS), action: optNul(KEY_ACTION) },
  [`${kind}MouseMove`]: { ...CONNECTION, x: COORD, y: COORD },
  [`${kind}MouseDrag`]: { ...CONNECTION, from_x: COORD, from_y: COORD, to_x: COORD, to_y: COORD, button: optNul(BUTTON) },
  [`${kind}MouseScroll`]: { ...CONNECTION, x: COORD, y: COORD, delta: COORD, vertical: optNul(bool) },
  [`${kind}GetDimensions`]: CONNECTION,
});

const REMOTE: Record<string, Shape> = {
  ...REMOTE_SCREEN('Rdp'),
  ...REMOTE_SCREEN('Vnc'),
  RdpScreenshot: { ...CONNECTION, format: optNul(choice('png', 'jpeg')), quality: optNul(QUALITY), region: optNul({ kind: 'array', of: COORD, max: 4, length: 4 }), max_width: optNul(PIXELS) },
  RdpType: { ...CONNECTION, text: TEXT, delay_ms: optNul(num(0, 60_000)), vault: VAULT },
  RdpResize: { ...CONNECTION, width: PIXELS, height: PIXELS },
  VncScreenshot: { ...CONNECTION, format: optNul(choice('png', 'jpeg')), quality: optNul(QUALITY), max_width: optNul(PIXELS) },
  VncType: { ...CONNECTION, text: TEXT, vault: VAULT },
};

const TERMINAL: Record<string, Shape> = {
  TerminalWrite: { ...SESSION, data: BYTES(1_000_000), vault: VAULT },
  TerminalReadBuffer: { ...SESSION, lines: optNul(int(0, 1_000_000)) },
  TerminalExecute: { ...SESSION, command: TEXT, timeout_ms: CLAMPED, shell: optNul(str(32)), vault: VAULT },
  TerminalSendKeys: { ...SESSION, data: BYTES(1_000_000), wait_ms: CLAMPED, idle_ms: CLAMPED, vault: VAULT },
  TerminalReadScreen: { ...SESSION, lines: CLAMPED },
  LocalShellCreate: { shell_type: optNul(str(32)), working_directory: optNul(str(4_096)) },
  CommandExecute: { entry_id: ID, timeout_ms: optNul(TIMER_MS), vault: VAULT },
};

const CONNECTIONS: Record<string, Shape> = {
  ConnectionList: { vault: VAULT },
  ConnectionOpen: {
    connection_type: str(32, { nonEmpty: true }),
    host: optNul(str(1_024)),
    port: optNul(int(0, 65_535)),
    credential_id: OPT_ID,
    username: optNul(NAME),
    password: optNul(TEXT),
    private_key: optNul(TEXT),
    ssh_auth_method: optNul(str(32)),
    vault: VAULT,
  },
  ConnectionOpenEntry: { entry_id: ID, ssh_auth_method: optNul(str(32)), vault: VAULT },
  ConnectionClose: { id: ID },
};

const CREDENTIALS: Record<string, Shape> = {
  CredentialList: { vault: VAULT },
  CredentialGet: { id: ID, reveal: optNul(bool), purpose: optNul(str(4_096)), vault: VAULT },
  CredentialCreate: {
    name: NAME,
    username: optNul(NAME),
    password: optNul(TEXT),
    domain: optNul(NAME),
    private_key: optNul(TEXT),
    tags: optNul(TAGS),
    credential_type: optNul(str(64)),
    public_key: optNul(TEXT),
    fingerprint: optNul(str(1_024)),
    totp_secret: optNul(str(1_024)),
    totp_issuer: optNul(NAME),
    totp_label: optNul(NAME),
    totp_algorithm: optNul(str(32)),
    totp_digits: optNul(int(0, 100)),
    totp_period: optNul(int(0, 86_400)),
    ssh_auth_method: optNul(str(32)),
    vault: VAULT,
  },
  CredentialDelete: { id: ID, vault: VAULT },
  SshKeyGenerate: {
    name: NAME,
    type: choice('ed25519', 'rsa', 'ecdsa'),
    bits: optNul(int(0, 16_384)),
    curve: optNul(str(64)),
    comment: optNul(NAME),
    tags: optNul(TAGS),
    vault: VAULT,
  },
};

const ENTRIES: Record<string, Shape> = {
  EntryGetInfo: { id: ID, include_notes: optNul(bool), vault: VAULT },
  EntryGetDocument: { id: ID, vault: VAULT },
  EntryUpdateNotes: { id: ID, notes: LONG_TEXT, vault: VAULT },
  EntryList: { entry_type: optNul(str(64)), folder_id: OPT_ID, tags: optNul(TAGS), limit: optNul(int(0, 100_000)), vault: VAULT },
  EntrySearch: { query: TEXT, entry_type: optNul(str(64)), limit: optNul(int(0, 100_000)), vault: VAULT },
  DocumentCreate: { name: NAME, content: LONG_TEXT, folder_id: OPT_ID, tags: optNul(TAGS), vault: VAULT },
  DocumentUpdate: { id: ID, content: LONG_TEXT, name: optNul(NAME), vault: VAULT },
};

const SECRETS: Record<string, Shape> = {
  SecretCreate: { owner_id: str(512), label: optNul(NAME), value: optNul(TEXT), generate: optNul(either(bool, obj(4_096))), vault: VAULT },
  SecretRotate: { secret: str(1_024), value: optNul(TEXT), generate: optNul(either(bool, obj(4_096))), vault: VAULT },
  SecretCommit: { secret: str(1_024), vault: VAULT },
  SecretDiscard: { secret: str(1_024), vault: VAULT },
  SecretCapture: { owner_id: str(512), label: optNul(NAME), connection_id: optNul(str(512)), pattern: optNul(str(4_096)), selector: optNul(SELECTOR), vault: VAULT },
};

const KNOWLEDGE: Record<string, Shape> = {
  KbContext: { entry_id: optNul(str(512)), folder_id: optNul(str(512)), vault: VAULT },
  KbSearch: { query: optNul(TEXT), kind: optNul(str(64)), entry_id: optNul(str(512)), vault: VAULT },
  KbRead: { article_id: optNul(str(512)), entry_id: optNul(str(512)), vault: VAULT },
  KbWrite: {
    article_id: optNul(str(512)),
    entry_id: optNul(str(512)),
    folder_id: optNul(str(512)),
    title: optNul(NAME),
    kind: optNul(str(64)),
    content: optNul(LONG_TEXT),
    summary: optNul(TEXT),
    tags: optNul(TAGS),
    pinned: optNul(bool),
    reason: optNul(TEXT),
    status: optNul(str(64)),
    scope: optNul(str(64)),
    vault: VAULT,
  },
  KbLog: { entry_id: optNul(str(512)), text: optNul(TEXT), vault: VAULT },
  KbVerify: { article_id: optNul(str(512)), entry_id: optNul(str(512)), still_true: optNul(bool), note: optNul(TEXT), vault: VAULT },
  KbArchive: { article_id: optNul(str(512)), entry_id: optNul(str(512)), vault: VAULT },
  KbImportNotes: { entry_id: optNul(str(512)), articles: optNul(list(obj(1_000_000), 1_000)), notes_after: optNul(str(32)), vault: VAULT },
  KbDismissMigration: { entry_id: optNul(str(512)), vault: VAULT },
};

const MEMORY: Record<string, Shape> = {
  MemorySave: { text: optNul(TEXT), about: optNul(str(32)), vault: optNul(str(1_024)), replaces: optNul(list(str(512), 1_000)) },
  MemoryForget: { ids: optNul(list(str(512), 1_000)) },
  MemoryList: { query: optNul(TEXT), vault: optNul(str(1_024)) },
  MemoryTidy: { merge: optNul(list(obj(1_000_000), 1_000)), forget: optNul(list(str(512), 1_000)) },
};

const SCHEDULED: Record<string, Shape> = {
  ScheduledChatList: {},
  ScheduledChatCreate: {
    name: optNul(NAME),
    instructions: optNul(TEXT),
    provider: optNul(str(32)),
    model: optNul(str(256)),
    effort: optNul(str(32)),
    approval_mode: optNul(str(32)),
    vaults: optNul(either(str(32), list(str(512), 1_000))),
    timing: optNul(obj(16_384)),
  },
  ScheduledChatDelete: { scheduled_chat_id: str(512) },
};
SCHEDULED.ScheduledChatUpdate = { ...SCHEDULED.ScheduledChatCreate, scheduled_chat_id: str(512), paused: optNul(bool) };

/** Every request type the socket takes, and its shape; any of them may name a vault (request-vault.ts). */
export const REQUEST_SHAPES: Readonly<Record<string, Shape>> = Object.freeze(Object.fromEntries(Object.entries({
  ...WEB,
  ...REMOTE,
  ...TERMINAL,
  ...CONNECTIONS,
  ...CREDENTIALS,
  ...ENTRIES,
  ...SECRETS,
  ...KNOWLEDGE,
  ...MEMORY,
  ...SCHEDULED,
  GetTierInfo: {},
}).map(([type, shape]) => [type, { vault: VAULT, ...shape }])));

/** Why `value` does not fit `field`; null when it does. */
function misfit(field: Field, value: unknown): string | null {
  if (value === undefined) return field.optional ? null : 'is required';
  if (value === null) return field.nullable ? null : 'may not be null';
  switch (field.kind) {
    case 'any':
      return null;
    case 'string':
      if (typeof value !== 'string') return 'must be text';
      if (value.length > field.max) return `is longer than ${field.max} characters`;
      if (field.nonEmpty && value === '') return 'may not be empty';
      if (field.oneOf && !field.oneOf.includes(value)) return `must be one of: ${field.oneOf.join(', ')}`;
      return null;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return 'must be a finite number';
      if (field.int && !Number.isInteger(value)) return 'must be a whole number';
      if (value < field.min || value > field.max) return `must be from ${field.min} to ${field.max}`;
      return null;
    case 'boolean':
      return typeof value === 'boolean' ? null : 'must be true or false';
    case 'array': {
      if (!Array.isArray(value)) return 'must be a list';
      if (value.length > field.max) return `has more than ${field.max} items`;
      if (field.length !== undefined && value.length !== field.length) return `must have ${field.length} items`;
      const bad = value.findIndex((item) => misfit(field.of, item) !== null);
      return bad === -1 ? null : `item ${bad} ${misfit(field.of, value[bad])}`;
    }
    case 'object': {
      if (typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return 'must be an object';
      return JSON.stringify(value).length > field.maxChars ? `is larger than ${field.maxChars} characters` : null;
    }
    case 'either':
      return field.of.some((f) => misfit({ ...f, optional: false, nullable: false }, value) === null) ? null : 'is not one of the accepted forms';
  }
}

/** The payload without the fields the socket would drop; null for a type the socket does not know. */
export function namedFields(type: string, payload: Readonly<Record<string, unknown>>): Record<string, unknown> | null {
  if (!Object.hasOwn(REQUEST_SHAPES, type)) return null;
  const shape = REQUEST_SHAPES[type];
  return Object.fromEntries(Object.entries(payload).filter(([name]) => Object.hasOwn(shape, name)));
}

export type CheckedRequest<R> = { readonly ok: R } | { readonly refused: IpcResponse };

/**
 * The request with only the fields its shape names, each checked; or the refusal. The request's
 * other parts (who sends it, its proof) are kept as they are.
 */
export function checkRequest<R extends { type: string; payload?: unknown }>(request: R): CheckedRequest<R & { payload: Record<string, unknown> }> {
  const refuse = (why: string) => ({ refused: errorResponse(INVALID_REQUEST, `${why} Nothing was done.`) });
  const shape = typeof request.type === 'string' && Object.hasOwn(REQUEST_SHAPES, request.type) ? REQUEST_SHAPES[request.type] : null;
  if (shape === null) return refuse('This request type is not known.');
  const raw = request.payload ?? {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return refuse('The request payload must be an object.');
  const given = raw as Record<string, unknown>;
  const payload: Record<string, unknown> = {};
  for (const [name, field] of Object.entries(shape)) {
    const value = Object.hasOwn(given, name) ? given[name] : undefined;
    const why = misfit(field, value);
    if (why !== null) return refuse(`${name} ${why}.`);
    if (value !== undefined) payload[name] = value;
  }
  return { ok: { ...request, payload } };
}
