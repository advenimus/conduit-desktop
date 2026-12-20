// @vitest-environment node
// A memory in a team vault never reaches the server in plain text: read from the row as the server holds it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inMemoryUses } from '../memory-uses.js';
import { FakeTeamServer } from '../../vault/__tests__/team-sync-fake-server.js';

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('../../backend/realtime.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../backend/realtime.js')>()),
  watchRows: async () => ({ close: async () => undefined }),
}));

const { TeamSyncService } = await import('../../vault/team-sync.js');
const { ConduitVault } = await import('../../vault/vault.js');
const { decrypt } = await import('../../vault/crypto.js');
const { saveMemory } = await import('../memory-store.js');

const vek = crypto.randomBytes(32);
let dir: string;
let vault: InstanceType<typeof ConduitVault>;
let server: FakeTeamServer;
let sync: InstanceType<typeof TeamSyncService>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-team-row-'));
  vault = new ConduitVault(path.join(dir, 'team.conduit'));
  vault.initializeWithKey(vek);
  server = new FakeTeamServer();
  const db = server.db();
  sync = new TeamSyncService({ getAuthState: () => ({ user: { id: 'user-me' } }), getDb: () => db, getRealtimeOptions: () => ({ endpoint: 'http://localhost', projectId: 'p' }) } as never);
  vault.setOnMutation((m) => sync.onMutation(m));
  sync.start(vault, vek, 'team-vault-1', true);
});

afterEach(() => {
  sync.stop();
  vault.lock();
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('a memory in a team vault', () => {
  it('reaches the server row with its text sealed, also inside the sealed config', async () => {
    const ref = { id: 'team-vault-1', name: 'Acme', kind: 'team' as const, vault, usable: true };
    const ports = { vaults: () => [ref], unopened: () => [], home: () => null, openVaults: () => [ref], uses: inMemoryUses(), teamMemory: () => 'unknown' as const, person: () => 'Chris', now: () => new Date().toISOString() };
    const saved = saveMemory(ports, { text: 'Acme restarts servers only after 6 pm', about: 'vault' }, { kind: 'user', device: 'desktop' });
    await vi.advanceTimersByTimeAsync(5_000);

    const row = server.get('vault_entries', saved.id)!;
    expect(row.name).toBe('Memory');
    expect(JSON.stringify(row)).not.toContain('6 pm');
    const config = JSON.parse(decrypt(Buffer.from(row.config_encrypted as string, 'base64'), vek).toString('utf-8'));
    expect(JSON.stringify(config)).not.toContain('6 pm');
    expect(vault.openText(config.memory_text, saved.id)).toBe('Acme restarts servers only after 6 pm');
    // Who saved it travels only inside the sealed config.
    expect(config.memory.author.person).toBe('Chris');
    expect(JSON.stringify(row)).not.toContain('Chris');
  });
});
