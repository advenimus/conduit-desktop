/** A signed-in app with a personal vault and a team vault open, for the sign-out tests. */

interface FakeEntry {
  id: string;
  name: string;
  entry_type: string;
  notes: string | null;
  config: Record<string, unknown>;
  tags: string[];
  folder_id: string | null;
  parent_entry_id: string | null;
  credential_id: string | null;
  host: string | null;
  created_at: string;
  updated_at: string;
}

function entry(id: string, name: string): FakeEntry {
  return {
    id, name, entry_type: 'ssh', notes: null, config: {}, tags: [], folder_id: null, parent_entry_id: null,
    credential_id: null, host: 'db.internal', created_at: '2026-10-01T00:00:00.000Z', updated_at: '2026-10-01T00:00:00.000Z',
  };
}

function fakeVault(path: string, entries: FakeEntry[]) {
  let unlocked = true;
  const guard = () => {
    if (!unlocked) throw new Error('Vault is locked');
  };
  const byId = new Map(entries.map((e) => [e.id, e]));
  return {
    isUnlocked: () => unlocked,
    lock: () => void (unlocked = false),
    getFilePath: () => path,
    setOnMutation: () => undefined,
    listEntries: () => (guard(), [...byId.values()]),
    listFolders: () => (guard(), []),
    getEntryMeta: (id: string) => {
      guard();
      const e = byId.get(id);
      if (!e) throw new Error(`Entry not found: ${id}`);
      return e;
    },
    runNonInteractive: <T>(fn: () => T) => fn(),
  };
}

export type FakeVault = ReturnType<typeof fakeVault>;

export const PERSONAL_PATH = '/vaults/Work.conduit';
export const PERSONAL_LINEAGE = 'lineage-work';
export const TEAM_ID = 'team-vault-1';

export interface FakeUser {
  readonly id: string;
}

export function signedInApp(signedIn = true) {
  const personal = fakeVault(PERSONAL_PATH, [entry('p1', 'Prod database')]);
  const team = fakeVault('/team', [entry('t1', 'Team router')]);
  const teamOpen = new Set([TEAM_ID]);
  const teamClosedListeners: ((id: string) => void)[] = [];
  const closedSessions: unknown[] = [];
  const windowSends: [string, unknown][] = [];
  const mainWindow = { isDestroyed: () => false, webContents: { send: (channel: string, payload: unknown) => void windowSends.push([channel, payload]) } };
  const authListeners: (() => void)[] = [];
  let user: FakeUser | null = signedIn ? { id: 'user-a' } : null;
  const notifyAuth = () => {
    for (const cb of authListeners) cb();
  };

  const state = {
    vault: personal,
    currentVaultPath: PERSONAL_PATH,
    personalLockReason: null as string | null,
    currentMasterPassword: 'pw' as string | null,
    vaultWatcher: null,
    backupVault: null as unknown,
    chatStore: { lock: () => undefined },
    cloudSync: { disable: () => undefined },
    localBackup: { disable: () => undefined },
    mcpConnections: new Map(),
    terminalManager: { listSessions: () => [], isAgentTerminal: () => false, isConnected: () => false },
    rdpManager: { get: () => undefined },
    vncManager: { get: () => undefined },
    webManager: { listSessions: () => [] },
    getMainWindow: () => mainWindow,
    getActiveVault: () => (teamOpen.has(TEAM_ID) ? team : personal),
    // The registry holds the personal vault while it is unlocked and the team vault while it is open.
    openVaults: {
      list: () => [
        ...(personal.isUnlocked() ? [{ id: PERSONAL_LINEAGE, kind: 'personal', vault: personal, name: null, teamId: null, lockReason: null }] : []),
        ...(teamOpen.has(TEAM_ID) ? [{ id: TEAM_ID, kind: 'team', vault: team, name: 'Ops team', teamId: 'team-a', lockReason: null }] : []),
      ],
      get: (id: string) => state.openVaults.list().find((o) => o.id === id) ?? null,
    },
    closeSessionsOf: async (locked: unknown) => void closedSessions.push(locked),
    appSync: {
      hasSession: () => personal.isUnlocked(),
      hasSelectedSession: () => personal.isUnlocked(),
      heldVaults: () => (personal.isUnlocked() ? [{ lineageId: PERSONAL_LINEAGE, vault: personal, path: PERSONAL_PATH }] : []),
      lock: async () => personal.lock(),
      lockAll: async () => personal.lock(),
      lockVault: async () => personal.lock(),
      signedOut: async () => undefined,
    },
    teamVaultManager: {
      openVaultIds: () => [...teamOpen],
      getActiveVaultId: () => (teamOpen.has(TEAM_ID) ? TEAM_ID : null),
      getActiveVaultName: () => (teamOpen.has(TEAM_ID) ? 'Ops team' : null),
      closeTeamVault: (id: string | null = TEAM_ID) => {
        if (id === null || !teamOpen.delete(id)) return;
        team.lock();
        for (const cb of teamClosedListeners) cb(id);
      },
      onClosed: (cb: (id: string) => void) => void teamClosedListeners.push(cb),
    },
    authService: {
      getAuthState: () => ({ user, profile: null }),
      onStateChange: (cb: () => void) => void authListeners.push(cb),
      /** AuthService.signOut: the account is gone, then every listener hears it. */
      signOut: async () => {
        user = null;
        notifyAuth();
      },
      /** Another account's session adopted over this one (a sign-in handoff). */
      adopt: (next: FakeUser) => {
        user = next;
        notifyAuth();
      },
    },
  };
  return { state, personal, team, closedSessions, windowSends };
}

export type SignedInApp = ReturnType<typeof signedInApp>;
