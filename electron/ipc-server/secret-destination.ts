/**
 * Facts the secret typing rule needs, read in the main process only: where a typing request sends its
 * text (from the session record, never from anything the caller says about it) and which entry each
 * secret belongs to.
 */

import { readEmbedded } from '../services/knowledge/kb-model.js';
import type { DestinationPins } from '../services/secrets/destination-pin.js';
import type { SessionRecord, SessionVault } from '../services/session-record.js';
import { sameVault } from '../services/vault-lock-scope.js';
import type { AssetFacts, Destination, SecretOwnership, ShownReason } from '../services/secrets/secret-typing-rule.js';
import type { AgentPage } from '../services/web/manager.js';

/** The vault whose secrets the request types: a session's asset counts only when it is in that vault. */
export interface SecretVaultScope {
  unlocked(): unknown;
  ref(): SessionVault | null;
}

/** The slice of a vault the rule reads. */
export interface DestinationVault {
  getEntryMeta(id: string): { name: string; entry_type: string; host: string | null; port?: number | null; config: unknown };
  resolveCredential(entryId: string): { source_entry_id: string | null } | null;
  getEncryptionKey(): Buffer;
}

export interface DestinationState {
  readonly mcpConnections: { get(sessionId: string): SessionRecord | undefined };
  readonly webManager: {
    getUrl(sessionId: string): string;
    /** The address of the frame that typed text goes into; null when no frame has focus. */
    getFocusedFrameUrl(sessionId: string): string | null;
    /** What agents did to the page in front; null when Conduit can't tell one page from the next. */
    agentPage(sessionId: string): AgentPage | null;
  };
  readonly destinationPins: Pick<DestinationPins, 'matches'>;
}

/** The request field naming the session each typing request types into. */
export const TYPING_SESSION_FIELD: Readonly<Record<string, string>> = {
  TerminalExecute: 'session_id',
  TerminalSendKeys: 'session_id',
  RdpType: 'connection_id',
  VncType: 'connection_id',
  WebSessionType: 'session_id',
  WebSessionFillInput: 'session_id',
};

/**
 * How the agent could read back what each typing request types. Only a field fill can land where
 * it does not show: a password field (the fill checks it) of a page no agent script ran in.
 */
const SHOWN_BY: Readonly<Record<string, ShownReason>> = {
  TerminalExecute: 'command',
  TerminalSendKeys: 'terminal',
  RdpType: 'screen',
  VncType: 'screen',
  WebSessionType: 'field',
};

function shownBy(type: string, page: AgentPage | null): ShownReason | null {
  if (type === 'WebSessionType' && page?.scripted) return 'page_script';
  if (type !== 'WebSessionFillInput') return SHOWN_BY[type] ?? 'field';
  if (page === null || !page.checkable) return 'field';
  return page.scripted ? 'page_script' : null;
}

/**
 * Which document of a web session the text goes into: typing goes to the focused frame, filling a
 * field runs in the top page.
 */
const WEB_DOCUMENT: Readonly<Record<string, 'focused' | 'top'>> = {
  WebSessionType: 'focused',
  WebSessionFillInput: 'top',
};

/** How the question shows the destination to the user. */
export interface DestinationLabel {
  readonly kind: 'session' | 'new_connection';
  readonly name: string;
  readonly connection_type: string;
  /** The page in view for a web session, else the host. */
  readonly address: string | null;
}

export interface DestinationView {
  readonly destination: Destination;
  readonly label: DestinationLabel | null;
  /** Equal for two reads only when nothing the rule or the question depends on changed in between. */
  readonly key: string;
}

/** The session's asset, read only when the secrets come from the vault the session was opened from. */
function assetOf(record: SessionRecord, secrets: SecretVaultScope, pins: DestinationState['destinationPins']): AssetFacts | null {
  const { entryId, vault: opened } = record.origin;
  if (!entryId || opened === null || !sameVault(opened, secrets.ref())) return null;
  const vault = secrets.unlocked() as DestinationVault | null;
  if (vault === null) return null;
  try {
    const meta = vault.getEntryMeta(entryId);
    const login = vault.resolveCredential(entryId);
    return {
      id: entryId,
      vault: opened,
      entryType: meta.entry_type,
      credentialId: login?.source_entry_id ?? null,
      site: meta.host,
      pinned: pins.matches(opened, vault, entryId),
    };
  } catch {
    return null;
  }
}

function view(destination: Destination, label: DestinationLabel | null, pageKey: string | null = null): DestinationView {
  return { destination, label, key: JSON.stringify([destination, label, pageKey]) };
}

const UNKNOWN = view({ kind: 'unknown' }, null);

function text(payload: Record<string, unknown>, field: string): string | null {
  const value = payload[field];
  return typeof value === 'string' ? value : null;
}

/** Where `request` would type its text. ConnectionOpen types into a server the caller named. */
export function destinationOf(
  state: DestinationState,
  request: { type: string; payload?: Record<string, unknown> },
  secrets: SecretVaultScope,
): DestinationView {
  const payload = request.payload ?? {};
  if (request.type === 'ConnectionOpen') {
    const type = text(payload, 'connection_type') ?? 'unknown';
    const host = text(payload, 'host') ?? '';
    const port = typeof payload.port === 'number' ? `:${payload.port}` : '';
    return view({ kind: 'new_connection' }, { kind: 'new_connection', name: `${type.toUpperCase()} ${host}${port}`, connection_type: type, address: `${host}${port}` });
  }
  const field = TYPING_SESSION_FIELD[request.type];
  const sessionId = field ? text(payload, field) : null;
  const record = sessionId ? state.mcpConnections.get(sessionId) : undefined;
  if (!sessionId || !record) return UNKNOWN;
  const web = record.connection_type === 'web';
  let page: string | null = null;
  let agentPage: AgentPage | null = null;
  if (web) {
    try {
      page = WEB_DOCUMENT[request.type] === 'top' ? state.webManager.getUrl(sessionId) : state.webManager.getFocusedFrameUrl(sessionId);
      agentPage = state.webManager.agentPage(sessionId);
    } catch {
      return UNKNOWN;
    }
  }
  return view(
    { kind: 'session', asset: assetOf(record, secrets, state.destinationPins), page, web, shows: shownBy(request.type, agentPage) },
    { kind: 'session', name: record.name, connection_type: record.connection_type, address: page ?? record.host },
    agentPage?.key ?? null,
  );
}

/** Which entry a ref's secret belongs to, in the vault it was read from; null when that vault has no such entry. */
export function ownershipOf(
  vault: DestinationVault,
  id: string,
  from: SessionVault | null,
  pins: DestinationState['destinationPins'],
): SecretOwnership | null {
  let config: unknown;
  try {
    config = vault.getEntryMeta(id).config;
  } catch {
    return null;
  }
  const owner = readEmbedded(config)?.owner_id;
  const ownerId = typeof owner === 'string' && owner ? owner : null;
  return { id, vault: from, ownerId, pinned: ownerId !== null && from !== null && pins.matches(from, vault, id) };
}
