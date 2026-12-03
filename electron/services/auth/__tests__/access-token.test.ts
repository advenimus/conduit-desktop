// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { envConfig, nodeAppwrite } from './appwrite-mocks.js';

vi.mock('node-appwrite', () => nodeAppwrite());
vi.mock('../../backend/transport.js', () => ({ functionTransport: () => async () => ({ status: 500, body: '{}' }), directFiles: () => ({}) }));
vi.mock('electron', () => ({ app: {}, net: {}, safeStorage: {} }));
vi.mock('../../../ipc/settings.js', () => ({ readSettings: () => ({}) }));
vi.mock('../../env-config.js', () => envConfig());
vi.mock('../../state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));

const { AuthService } = await import('../auth-service.js');

afterEach(() => vi.unstubAllGlobals());

describe('AuthService.getAccessToken', () => {
  it('reuses a recent JWT, mints a new one when asked for a fresh one, and has none signed out', async () => {
    let minted = 0;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ jwt: `jwt-${++minted}` }), { status: 201 })));
    const svc = new AuthService();
    expect(await svc.getAccessToken()).toBeNull();
    (svc as unknown as { useSession: (s: string) => void }).useSession('secret');
    expect(await svc.getAccessToken()).toBe('jwt-1');
    expect(await svc.getAccessToken()).toBe('jwt-1');
    expect(await svc.getAccessToken({ fresh: true })).toBe('jwt-2');
    expect(await svc.getAccessToken()).toBe('jwt-2');
  });
});
