import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { apnsSettings } from '../../src/api/push/settings.ts';

const pem = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
const FULL = { CONDUIT_APNS_KEY: pem, CONDUIT_APNS_KEY_ID: 'ABC123DEFG', CONDUIT_APNS_TEAM_ID: 'TEAM123456', CONDUIT_APNS_TOPIC: 'com.example.app' };

describe('the APNs settings of the function', () => {
  it('send to production unless the stack says sandbox', () => {
    expect(apnsSettings(FULL)).toMatchObject({ origin: 'https://api.push.apple.com', topic: 'com.example.app', keyId: 'ABC123DEFG', teamId: 'TEAM123456' });
    expect(apnsSettings({ ...FULL, CONDUIT_APNS_ENVIRONMENT: 'sandbox' })?.origin).toBe('https://api.sandbox.push.apple.com');
  });

  it('read each part around stray spaces', () => {
    const padded = Object.fromEntries(Object.entries({ ...FULL, CONDUIT_APNS_ENVIRONMENT: 'sandbox' }).map(([k, v]) => [k, ` ${v} `]));
    expect(apnsSettings(padded)).toMatchObject({ origin: 'https://api.sandbox.push.apple.com', topic: 'com.example.app', keyId: 'ABC123DEFG', teamId: 'TEAM123456' });
  });

  it('send nothing when a part is missing or the key is not one', () => {
    for (const missing of ['CONDUIT_APNS_KEY', 'CONDUIT_APNS_KEY_ID', 'CONDUIT_APNS_TEAM_ID', 'CONDUIT_APNS_TOPIC']) {
      expect(apnsSettings({ ...FULL, [missing]: '' })).toBeNull();
      const { [missing]: _gone, ...without } = FULL as Record<string, string>;
      expect(apnsSettings(without)).toBeNull();
    }
    expect(apnsSettings({ ...FULL, CONDUIT_APNS_KEY: 'nope' })).toBeNull();
    expect(apnsSettings({ ...FULL, CONDUIT_APNS_ENVIRONMENT: 'staging' })).toBeNull();
  });
});
