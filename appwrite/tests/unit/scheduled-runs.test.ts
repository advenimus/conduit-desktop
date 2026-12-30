import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nightlyRun } from '../../src/runtime/housekeeping.ts';
import main from '../../src/runtime/main.ts';

vi.mock('../../src/runtime/housekeeping.ts', () => ({ nightlyRun: vi.fn(async () => ({ guards: 0 })) }));

const scheduled = (headers: Record<string, string>) => main({
  req: { headers: { 'x-appwrite-key': 'test-key', 'x-appwrite-trigger': 'schedule', ...headers }, bodyText: '' },
  res: { json: (body, status = 200) => ({ body, status }) },
  log: vi.fn(),
  error: vi.fn(),
});

beforeEach(() => {
  vi.stubEnv('CONDUIT_API_ENDPOINT', 'https://example.invalid/v1');
  vi.stubEnv('APPWRITE_FUNCTION_PROJECT_ID', 'test-project');
});

afterEach(() => {
  vi.mocked(nightlyRun).mockClear();
  vi.unstubAllEnvs();
});

describe('scheduled runs', () => {
  it.each([
    ['empty', { 'x-appwrite-user-id': '', 'x-appwrite-client-ip': '' }],
    ['absent', {}],
  ])('starts the nightly job when the caller headers are %s', async (_, headers) => {
    expect(await scheduled(headers)).toEqual({ status: 200, body: { guards: 0 } });
    expect(nightlyRun).toHaveBeenCalledOnce();
  });

  it.each([
    ['a user and an address', { 'x-appwrite-user-id': 'ann', 'x-appwrite-client-ip': '192.0.2.1' }],
    ['a user only', { 'x-appwrite-user-id': 'ann', 'x-appwrite-client-ip': '' }],
    ['an address only', { 'x-appwrite-user-id': '', 'x-appwrite-client-ip': '192.0.2.1' }],
  ])('refuses a run with %s', async (_, headers) => {
    expect(await scheduled(headers)).toMatchObject({ status: 403, body: { data: null, error: { code: '42501' } } });
    expect(nightlyRun).not.toHaveBeenCalled();
  });
});
