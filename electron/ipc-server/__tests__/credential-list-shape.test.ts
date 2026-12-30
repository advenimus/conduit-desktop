// @vitest-environment node
/** What an agent gets from the login list: the same fields, whatever else the vault hands the app's own windows. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));

const { handleCredentialRequest } = await import('../handlers/credentials.js');

const LOGIN = { id: 'c1', name: 'Login', username: 'u', domain: null, tags: [], credential_type: null, created_at: 't', icon: 'IconDatabase', color: '#ec4899' };

describe('CredentialList', () => {
  it('does not pass an entry\'s drawing or color to agents', async () => {
    const vault = { listCredentials: () => [LOGIN] };
    const reached = { reached: () => [{ vault, label: null }], skipped: () => [] };
    const response = await handleCredentialRequest({ type: 'CredentialList' }, {} as never, null, reached as never);
    const { credentials } = (response as { payload: { credentials: Record<string, unknown>[] } }).payload;
    expect(Object.keys(credentials[0]).sort()).toEqual(
      ['created_at', 'credential_type', 'domain', 'has_password', 'has_private_key', 'id', 'name', 'tags', 'updated_at', 'username'],
    );
  });
});
