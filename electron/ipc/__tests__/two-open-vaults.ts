import { vi } from 'vitest';
import { OpenVaultRegistry } from '../../services/open-vaults.js';
import { DestinationPins, memoryPinStorage } from '../../services/secrets/destination-pin.js';

export const PERSONAL_ID = 'lin-A';
export const TEAM_ID = 'tv-clinic';
export const TEAM = 'team-1';

const ENTRY = {
  id: 'e1',
  name: 'Web server',
  entry_type: 'ssh',
  host: '10.0.0.5',
  port: 22,
  username: 'root',
  password: 'pw',
  folder_id: null,
  parent_entry_id: null,
  config: {},
  notes: null,
  created_at: '2026-01-01T00:00:00Z',
};
const FOLDER = { id: 'f1', name: 'Servers', parent_id: null };

/** Records every method call as `<vault>.<method>`; reads answer with one entry and one folder; a `failing` method throws. */
export function recordingVault(name: string, log: string[], failing: readonly string[] = []) {
  const answers: Record<string, unknown> = {
    isUnlocked: true,
    listEntries: [ENTRY],
    listFolders: [FOLDER],
    listCredentials: [],
    listPasswordHistory: [],
    listPasswordAges: [],
    peekVaultId: `${name}-vault-id`,
    getFilePath: `/vaults/${name}.conduit`,
    runNonInteractive: undefined,
  };
  return new Proxy({ name } as Record<string, unknown>, {
    get(target, prop) {
      if (typeof prop !== 'string' || prop === 'then') return undefined;
      if (prop === 'name') return target.name;
      return (...args: unknown[]) => {
        log.push(`${name}.${prop}`);
        if (prop === 'runNonInteractive') return (args[0] as () => unknown)();
        if (failing.includes(prop)) throw new Error(`${prop} failed`);
        return prop in answers ? answers[prop] : { ...ENTRY };
      };
    },
  });
}

/**
 * A personal vault (lin-A) and a team vault (tv-clinic) open, the team vault in front. A call that
 * names lin-A must reach only `A.*`.
 */
export function twoOpenVaults({ personalFailing = [] as readonly string[] } = {}) {
  const log: string[] = [];
  const personal = recordingVault('A', log, personalFailing);
  const team = recordingVault('T', log);
  const openVaults = new OpenVaultRegistry<ReturnType<typeof recordingVault>>();
  openVaults.open({ id: PERSONAL_ID, kind: 'personal', vault: personal });
  openVaults.open({ id: TEAM_ID, kind: 'team', vault: team, teamId: TEAM, name: 'Clinic' });
  const recordAuditEvent = vi.fn(async () => undefined);
  return {
    log,
    personal,
    team,
    recordAuditEvent,
    openVaults,
    destinationPins: new DestinationPins(memoryPinStorage()),
    getMainWindow: () => null,
    teamVaultManager: { getActiveVaultId: () => TEAM_ID, getActiveTeamId: () => TEAM },
    teamService: { recordAuditEvent },
    authService: { getAuthState: () => ({ authMode: 'local', profile: null, user: { email: 'me@example.com' } }) },
  };
}

export type TwoOpenVaults = ReturnType<typeof twoOpenVaults>;

export const touched = (log: readonly string[]) => [...new Set(log.map((call) => call.split('.')[0]))];
