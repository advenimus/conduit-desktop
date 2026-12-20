import { createHash, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { checkPush, checkQueue, checkTarget, localTarget, prepareRelease } from '../../scripts/lib/release.ts';

const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
const push = { CONDUIT_APNS_KEY: key, CONDUIT_APNS_KEY_ID: 'ABCDEF1234', CONDUIT_APNS_TEAM_ID: 'TEAM123456', CONDUIT_APNS_TOPIC: 'com.conduitapp.ios', CONDUIT_APNS_ENVIRONMENT: 'production' };
const artifact = Buffer.from('tested bundle');
const pin = { project: 'release', deployment: 'prior', sha256: createHash('sha256').update(artifact).digest('hex') };
const queue = {
  $permissions: [], rowSecurity: false, enabled: true,
  columns: ['created_at', 'review_team', 'review_billing'].map((key) => ({ key, status: 'available', type: key === 'created_at' ? 'datetime' : 'boolean' })),
};
function fixture() {
  const current = vi.fn(async () => 'prior');
  const ensureQueue = vi.fn(async () => queue);
  const upload = vi.fn(async (_bytes: Buffer, _activate: false) => 'new');
  return { current, ensureQueue, upload };
}

describe('safe Appwrite release', () => {
  it('reserves automatic deployment for a local endpoint', () => {
    for (const host of ['localhost','127.0.0.1','[::1]']) expect(localTarget('http://' + host + ':8085/v1')).toBe(true);
    for (const endpoint of ['http://localhost.example.org/v1', 'https://host/v1', 'http://localhost@host/v1', 'http://host@127.0.0.1/v1','file:///v1','bad']) expect(localTarget(endpoint)).toBe(false);
  });
  it('validates Apple settings offline without printing credentials', () => {
    expect(() => checkPush(push, 'TEAM123456')).not.toThrow();
    for (const name of Object.keys(push)) expect(() => checkPush({ ...push, [name]: '' }, 'TEAM123456')).toThrow(/APNs/);
    for (const override of [{CONDUIT_APNS_TOPIC:'com.conduitapp.ios.dev'}, {CONDUIT_APNS_ENVIRONMENT:'sandbox'}, {CONDUIT_APNS_TEAM_ID:'OTHER12345'}, {CONDUIT_APNS_KEY_ID:'bad'}, {CONDUIT_APNS_KEY:'bad'}]) {
      expect(() => checkPush({...push,...override},'TEAM123456')).toThrow(/APNs/);
    }
  });
  it('rejects any publicly readable, incomplete, disabled or incompatible queue', () => {
    expect(() => checkQueue(queue)).not.toThrow();
    for (const change of [{ $permissions: ['read("any")'] }, { rowSecurity: true }, { enabled: false }, { columns: queue.columns.slice(1) }, { columns: queue.columns.map(c=>({...c,status:'pending'})) }, { columns: queue.columns.map(c=>({...c,type:'string'})) }]) {
      expect(()=>checkQueue({...queue,...change})).toThrow(/queue/);
    }
  });
  it('uploads the exact approved bytes, inactive, without switching or editing service configuration', async () => {
    const ops = fixture();
    await expect(prepareRelease(pin, 'release', artifact, ops)).resolves.toBe('new');
    expect(ops.upload).toHaveBeenCalledWith(artifact, false);
    expect(ops.current).toHaveBeenCalledTimes(2);
  });
  it('checks target, active release and digest before any write', async () => {
    for (const change of [{project:'staging'}, {deployment:'changed'}, {sha256:pin.sha256.slice(0,10)}, {sha256:'1'.repeat(64)}]) {
      const ops = fixture();
      await expect(prepareRelease({...pin,...change}, 'release', artifact, ops)).rejects.toThrow();
      expect(ops.ensureQueue).not.toHaveBeenCalled();
      expect(ops.upload).not.toHaveBeenCalled();
    }
  });
  it('stops before upload if the active deployment changes or permissions drift', async () => {
    const ops = fixture();
    ops.current.mockResolvedValueOnce('prior').mockResolvedValueOnce('other');
    await expect(prepareRelease(pin,'release',artifact,ops)).rejects.toThrow(/active/);
    ops.ensureQueue.mockResolvedValueOnce({...queue,rowSecurity:true});
    await expect(prepareRelease(pin,'release',artifact,ops)).rejects.toThrow(/queue/);
    expect(ops.upload).not.toHaveBeenCalled();
  });
});

describe('release endpoint and mode safety', () => {
  it('pins hosted preparation and protects hosted project IDs even when forwarded', () => {
    const local = 'http://localhost:8085/v1';
    const hosted = 'https://appwrite.cloudwise.ca/v1';
    expect(() => checkTarget(local, 'conduit-import', false)).not.toThrow();
    for (const id of ['conduit-staging','6acf9d610020fad67ba9']) {
      expect(() => checkTarget(local, id, false)).toThrow();
      expect(() => checkTarget(local, id, true)).toThrow();
      expect(() => checkTarget(hosted, id, false)).toThrow();
      expect(() => checkTarget(hosted, id, true)).not.toThrow();
      expect(() => checkTarget('https://other.example/v1', id, true)).toThrow();
    }
  });
});
