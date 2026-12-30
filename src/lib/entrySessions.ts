import { useEntryStore } from "../stores/entryStore";
import { isUnreportedId } from "../stores/open-vault-list";
import { useOpenSessionsStore, type OpenSession } from "../stores/openSessionsStore";
import { useSessionStore, type Session, type SessionType } from "../stores/sessionStore";
import { useVaultStore } from "../stores/vaultStore";
import { showOpenSession } from "./showSession";

/** What an entry's connection runs in. An info tab, a document and a command tab are not a session to go to. */
const CONNECTION_KINDS: ReadonlySet<string> = new Set<SessionType>(["ssh", "rdp", "vnc", "web"]);

/** RDP and VNC use the entry's id as the session's, so an entry cannot run two of those. */
export const canOpenSecondSession = (entryType: string | undefined): boolean => entryType === "ssh" || entryType === "web";

export interface EntrySession {
  readonly sessionId: string;
  readonly name: string;
  readonly kind: SessionType;
  readonly entryId: string;
  readonly vaultId: string | null;
  readonly chatId: string | null;
  readonly dropped: boolean;
  /** Opened by the person, not by a chat or an agent. */
  readonly own: boolean;
}

function frontVaultId(): string | null {
  const id = useVaultStore.getState().activeVaultId;
  return id !== null && !isUnreportedId(id) ? id : null;
}

function fromTab(tab: Session, record: OpenSession | undefined): EntrySession | null {
  const entryId = record ? record.entryId : (tab.entryId ?? null);
  if (entryId === null || !CONNECTION_KINDS.has(tab.type)) return null;
  const dropped = tab.status === "disconnected";
  // Only a tab that carries its entry can be reconnected in place; an agent's dropped one does not.
  if (dropped && !tab.entryId) return null;
  const vaultId = record ? (record.vault?.vaultId ?? null) : (tab.vaultId ?? null);
  const own = record ? record.openedBy.kind === "manual" : !tab.chatId;
  return { sessionId: tab.id, name: tab.title, kind: tab.type, entryId, vaultId, chatId: tab.chatId ?? null, dropped, own };
}

/** A session the main process records that no tab shows yet. */
function fromRecord(record: OpenSession): EntrySession | null {
  const { sessionId, name, connectionType, entryId, openedBy } = record;
  if (entryId === null || !CONNECTION_KINDS.has(connectionType)) return null;
  return {
    sessionId, name, entryId,
    kind: connectionType as SessionType,
    vaultId: record.vault?.vaultId ?? null,
    chatId: openedBy.kind === "chat" ? openedBy.chatId : null,
    dropped: false,
    own: openedBy.kind === "manual",
  };
}

/** Lower is better: a live or connecting session before a dropped one, then the person's own before an agent's. */
const preference = (s: EntrySession) => Number(s.dropped) * 2 + Number(!s.own);

/** The session of this entry to go to; null when it has none. No vault named: the one in front. */
export function findEntrySession(entryId: string, vaultId: string | null = frontVaultId()): EntrySession | null {
  const tabs = useSessionStore.getState().sessions;
  const recorded = useOpenSessionsStore.getState().sessions;
  const records = new Map(recorded.map((r) => [r.sessionId, r]));
  const tabIds = new Set(tabs.map((tab) => tab.id));
  // Tabs lead, so a tab still on its first id stands for the record that already has the session's own.
  const found = [
    ...tabs.map((tab) => fromTab(tab, records.get(tab.id))),
    ...recorded.filter((r) => !tabIds.has(r.sessionId)).map(fromRecord),
  ].filter((s): s is EntrySession => s !== null && s.entryId === entryId && s.vaultId === vaultId);
  return found.sort((a, b) => preference(a) - preference(b))[0] ?? null;
}

/** Whether the entry has a session that is live or connecting. */
export function isEntryOpen(entryId: string, ...named: [vaultId?: string | null]): boolean {
  const found = findEntrySession(entryId, ...named);
  return found !== null && !found.dropped;
}

/** Goes to the entry's session when it has one, reconnecting a dropped one where it is; else connects. */
export async function openOrShowEntry(entryId: string, ...named: [vaultId?: string | null]): Promise<void> {
  const found = findEntrySession(entryId, ...named);
  if (!found) return useEntryStore.getState().openEntry(entryId, ...named);
  showOpenSession(found);
  if (found.dropped) await useEntryStore.getState().reconnectSession(found.sessionId);
}
