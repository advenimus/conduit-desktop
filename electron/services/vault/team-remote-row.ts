// How a team vault's row from the server lands in the local copy, from Realtime or the full
// reconcile. A row is applied whoever wrote it: this account's other devices write with the same
// user id. A row equal to the local copy is left alone (this device's own write coming back). A row
// whose id has a local change still waiting to upload is left alone too, deleted or not: that
// upload replaces it on the server, and the next reconcile takes what the server kept. The
// reconcile also skips a row whose server updated_at is the one this device last held (it has not
// changed on the server since); Realtime rows come in the server's order and pass no marker.

export type RemoteRowAction = 'insert' | 'update' | 'delete' | 'skip';

export interface RemoteRowFacts {
  pendingLocalChange: boolean;
  existsLocally: boolean;
  cloudDeleted: boolean;
  sameAsLocal: boolean;
  cloudMarker: string | null;
  seenMarker: string | null;
}

export function remoteRowAction(facts: RemoteRowFacts): RemoteRowAction {
  if (facts.pendingLocalChange) return 'skip';
  if (facts.cloudDeleted) return facts.existsLocally ? 'delete' : 'skip';
  if (!facts.existsLocally) return 'insert';
  if (facts.sameAsLocal) return 'skip';
  if (facts.seenMarker !== null && facts.seenMarker === facts.cloudMarker) return 'skip';
  return 'update';
}

/** True when, after `action`, the local copy holds the server row as it is now. */
export function marksSeen(facts: RemoteRowFacts, action: RemoteRowAction): boolean {
  if (action === 'insert' || action === 'update') return true;
  return action === 'skip' && !facts.pendingLocalChange && !facts.cloudDeleted && facts.existsLocally && facts.sameAsLocal;
}

/** The server's updated_at of a row, as text, or null without one. */
export function markerOf(row: Record<string, unknown>): string | null {
  const v = row.updated_at;
  return typeof v === 'string' && v !== '' ? v : null;
}

/** The fields of an entry that team sync carries, decrypted. */
export interface TeamEntryContent {
  name: string;
  entry_type: string;
  folder_id: string | null;
  parent_entry_id: string | null;
  sort_order: number;
  host: string | null;
  port: number | null;
  username: string | null;
  domain: string | null;
  icon: string | null;
  color: string | null;
  notes: string | null;
  password: string | null;
  private_key: string | null;
  totp_secret: string | null;
  config: Record<string, unknown>;
  tags: string[];
  is_favorite: boolean;
  credential_id: string | null;
  credential_type: string | null;
}

const ENTRY_SCALARS = [
  'name', 'entry_type', 'folder_id', 'parent_entry_id', 'sort_order', 'host', 'port', 'username',
  'domain', 'icon', 'color', 'notes', 'password', 'private_key', 'totp_secret', 'is_favorite',
  'credential_id', 'credential_type',
] as const satisfies readonly (keyof TeamEntryContent)[];

export function sameEntryContent(a: TeamEntryContent, b: TeamEntryContent): boolean {
  return ENTRY_SCALARS.every((k) => a[k] === b[k])
    && JSON.stringify(a.config) === JSON.stringify(b.config)
    && JSON.stringify(a.tags) === JSON.stringify(b.tags);
}

/** The fields of a folder that team sync carries. */
export interface TeamFolderContent {
  name: string;
  parent_id: string | null;
  sort_order: number;
  icon: string | null;
  color: string | null;
}

const FOLDER_FIELDS = ['name', 'parent_id', 'sort_order', 'icon', 'color'] as const satisfies readonly (keyof TeamFolderContent)[];

export function sameFolderContent(a: TeamFolderContent, b: TeamFolderContent): boolean {
  return FOLDER_FIELDS.every((k) => a[k] === b[k]);
}
