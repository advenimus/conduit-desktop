// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const env = vi.hoisted(() => ({ dir: '', store: null as unknown }));
vi.mock('electron', () => ({
  app: { isPackaged: false, getVersion: () => '0.0.0-test', getAppPath: () => env.dir, getPath: () => env.dir },
  safeStorage: new Proxy({}, { get: (_t, k) => (env.store as Record<string | symbol, unknown>)[k] }),
}));
vi.mock('../env-config.js', async (importOriginal) => ({ ...(await importOriginal<object>()), getDataDir: () => env.dir }));

import { fakeSecureStore, type FakeSecureStore } from '../secure-store/__tests__/fake-secure-store.js';
import { removeManagedSection } from '../agent-instructions.js';
import { ensureConduitServerApproved } from '../ai/agent-mcp-approval.js';
import '../analytics.js';
import { readSessionFile, writeSessionFile } from '../auth/session-file.js';
import { getBiometricService } from '../vault/biometric.js';
import { biometricFilePath } from '../vault/biometric-keys.js';
import { generateIdentityKeyPair, getOrCreateDeviceId } from '../vault/team-crypto.js';
import { createTeamKeyStore } from '../vault/team-key-store.js';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

let store: FakeSecureStore;
const inDir = (name: string) => path.join(env.dir, name);

/** The disk fills up, or the computer stops, with half of the file written. */
function writesStopHalfway() {
  const real = fs.writeFileSync;
  vi.spyOn(fs, 'writeFileSync').mockImplementation((target, data) => {
    const bytes = Buffer.from(data as string);
    real(target, bytes.subarray(0, Math.floor(bytes.length / 2)));
    throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
  });
}

/** Runs the save with writes that stop halfway, and says whether the file still holds what it did. */
async function keptThrough(file: string, save: () => unknown): Promise<boolean> {
  const before = fs.readFileSync(file);
  writesStopHalfway();
  await Promise.resolve()
    .then(save)
    .catch(() => {});
  expect(fs.writeFileSync).toHaveBeenCalled();
  vi.restoreAllMocks();
  return fs.readFileSync(file).equals(before);
}

beforeEach(() => {
  env.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-whole-files-'));
  store = fakeSecureStore();
  env.store = store;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(env.dir, { recursive: true, force: true });
});

describe('a save that fails halfway leaves the old file whole:', () => {
  it('the saved sign-in, saved again or sealed again', async () => {
    const file = inDir('session.enc');
    await writeSessionFile(store, 'darwin', file, '{"session_secret":"first"}');
    expect(await keptThrough(file, () => writeSessionFile(store, 'darwin', file, '{"session_secret":"second"}'))).toBe(true);
    store.rotate();
    expect(await keptThrough(file, () => readSessionFile(store, 'darwin', file))).toBe(true);
  });

  it('the team key, saved again or sealed again', async () => {
    const file = inDir('conduit-identity-key-user-1.enc');
    const keys = createTeamKeyStore({ source: () => ({ store, platform: 'darwin' }), dataDir: () => env.dir });
    await keys.store(generateIdentityKeyPair().privateDer, 'user-1');
    expect(await keptThrough(file, () => keys.store(generateIdentityKeyPair().privateDer, 'user-1'))).toBe(true);
    store.rotate();
    expect(await keptThrough(file, () => keys.load('user-1'))).toBe(true);
  });

  it('an unsealed team key of an earlier version, when it is sealed', async () => {
    const file = inDir('conduit-identity-key-user-1.enc');
    fs.writeFileSync(file, generateIdentityKeyPair().privateDer.toString('base64'));
    const keys = createTeamKeyStore({ source: () => ({ store, platform: 'darwin' }), dataDir: () => env.dir });
    expect(await keptThrough(file, () => keys.load('user-1'))).toBe(true);
  });

  it('the password kept for Touch ID', async () => {
    const file = biometricFilePath(inDir('biometric'), 'vault-a');
    await getBiometricService().storePassword('vault-a', 'Fake-Master-Pw-1');
    expect(await keptThrough(file, () => getBiometricService().storePassword('vault-a', 'Fake-Master-Pw-2'))).toBe(true);
  });

  it("the user's own CLAUDE.md, when Conduit's old section is taken out", async () => {
    const file = inDir('CLAUDE.md');
    fs.writeFileSync(file, 'My own rules\n\n<!-- conduit-managed-start -->\nold\n<!-- conduit-managed-end -->\n\nMore of mine\n');
    expect(await keptThrough(file, () => removeManagedSection(file))).toBe(true);
  });

  it("an agent folder's Claude Code settings", async () => {
    const file = inDir('.claude/settings.local.json');
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, '{"disabledMcpjsonServers":["conduit"],"theirs":true}');
    expect(await keptThrough(file, () => ensureConduitServerApproved(env.dir))).toBe(true);
  });
});

describe('an id whose first save fails halfway is made anew, never read back as half an id:', () => {
  it("this computer's device id", () => {
    writesStopHalfway();
    expect(() => getOrCreateDeviceId('user-1')).toThrow('ENOSPC');
    vi.restoreAllMocks();
    expect(getOrCreateDeviceId('user-1')).toMatch(UUID);
  });

  it('the anonymous id', async () => {
    vi.stubEnv('POSTHOG_API_KEY', 'test-key');
    const sent: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, request: { body: string }) => sent.push((JSON.parse(request.body) as { distinct_id: string }).distinct_id));
    const start = async () => {
      vi.resetModules();
      return (await import('../analytics.js')).track;
    };
    const first = await start();
    writesStopHalfway();
    first('app_started');
    vi.restoreAllMocks();
    (await start())('app_started');
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    expect(sent).toEqual([expect.stringMatching(UUID), expect.stringMatching(UUID)]);
  });
});
