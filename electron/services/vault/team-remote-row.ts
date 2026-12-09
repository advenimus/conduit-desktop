// How a team vault's Realtime row lands in the local copy. A row is applied whoever wrote it:
// this account's other devices write with the same user id. This device's own writes come back
// too, as rows equal to what it holds, and are left alone. A row whose id has a local change
// still waiting to upload is left alone as well: that upload replaces it on the server.

export type RemoteRowAction = 'insert' | 'update' | 'skip';

export interface RemoteRowFacts {
  pendingLocalChange: boolean;
  existsLocally: boolean;
  sameAsLocal: boolean;
}

export function remoteRowAction(facts: RemoteRowFacts): RemoteRowAction {
  if (facts.pendingLocalChange) return 'skip';
  if (!facts.existsLocally) return 'insert';
  return facts.sameAsLocal ? 'skip' : 'update';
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
}

const ENTRY_SCALARS = [
  'name', 'entry_type', 'folder_id', 'parent_entry_id', 'sort_order', 'host', 'port', 'username',
  'domain', 'icon', 'color', 'notes', 'password', 'private_key', 'totp_secret', 'is_favorite',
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
