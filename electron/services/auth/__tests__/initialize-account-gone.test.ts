// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { envConfig, nodeAppwrite } from './appwrite-mocks.js';

vi.mock('node-appwrite', () => nodeAppwrite());
vi.mock('electron', () => ({ app: {}, net: {}, safeStorage: {} }));
vi.mock('../../../ipc/settings.js', () => ({ readSettings: () => ({}) }));
vi.mock('../../env-config.js', () => envConfig());
vi.mock('../../state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));

const { AuthService } = await import('../auth-service.js');

interface Inside {
  currentState: { user: { id: string } | null };
  _doInitialize: () => Promise<unknown>;
}

/** An AuthService signed in as `before`, whose next initialize ends with `after`. */
function service(before: string | null, after: string | null) {
  const svc = new AuthService();
  const inside = svc as unknown as Inside;
  inside.currentState = { user: before === null ? null : { id: before } };
  inside._doInitialize = async () => {
    inside.currentState = { user: after === null ? null : { id: after } };
    return inside.currentState;
  };
  const heard = vi.fn();
  svc.onStateChange(heard);
  return { svc, heard };
}

describe('initialize run again (a window reload)', () => {
  it('tells listeners when the signed-in account is gone (a session revoked or expired meanwhile)', async () => {
    const { svc, heard } = service('user-a', null);
    await svc.initialize();
    expect(heard).toHaveBeenCalledWith(expect.objectContaining({ user: null }));
  });

  it('says nothing extra when the same account is still signed in', async () => {
    const { svc, heard } = service('user-a', 'user-a');
    await svc.initialize();
    expect(heard).not.toHaveBeenCalled();
  });

  it('says nothing extra at the first start with no account', async () => {
    const { svc, heard } = service(null, null);
    await svc.initialize();
    expect(heard).not.toHaveBeenCalled();
  });
});
