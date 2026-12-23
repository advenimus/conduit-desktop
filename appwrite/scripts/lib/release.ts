import { createHash } from 'node:crypto';
import { apnsSettings } from '../../src/api/push/settings.ts';

export function localTarget(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return ['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      && !url.username && !url.password && url.pathname === '/v1' && !url.search && !url.hash;
  } catch {
    return false;
  }
}

// The project pin still matters on loopback, which could be an SSH tunnel.
export function checkTarget(endpoint: string, project: string, preparing: boolean): void {
  const hosted = ['conduit-staging', '6acf9d610020fad67ba9'].includes(project);
  if (localTarget(endpoint) && !hosted && project) return;
  if (preparing && hosted && endpoint === 'https://appwrite.cloudwise.ca/v1') return;
  throw new Error('Unexpected deployment target. Hosted projects only accept pinned, inactive preparation.');
}

/** Checks the release app only, offline. No token generation or push request. */
export function checkPush(env: Record<string, string | undefined>, expectedTeam: string): void {
  const settings = apnsSettings(env);
  if (!settings || !/^[A-Z0-9]{10}$/.test(settings.keyId) || !/^[A-Z0-9]{10}$/.test(expectedTeam)
    || settings.teamId !== expectedTeam || settings.topic !== 'com.conduitapp.ios'
    || env.CONDUIT_APNS_ENVIRONMENT?.trim() !== 'production') {
    throw new Error('APNs release settings invalid. Check the private key, key ID, team, release topic and production environment.');
  }
}

type Queue = {
  $permissions: string[];
  enabled: boolean;
  rowSecurity: boolean;
  columns: unknown[];
};

export function checkQueue(table: Queue): void {
  const expected = { created_at: 'datetime', review_team: 'boolean', review_billing: 'boolean' };
  const columns = table.columns as { key: string; type: string; status: string; array?: boolean }[];
  if (!table.enabled || table.rowSecurity !== false || table.$permissions.length !== 0
    || columns.length !== Object.keys(expected).length
    || !Object.entries(expected).every(([key, type]) => columns.some(c => c.key === key && c.type === type && !c.array && c.status === 'available'))) {
    throw new Error('Deletion queue permissions or schema differ from the reviewed configuration.');
  }
}

interface ReleaseOps {
  current(): Promise<string>;
  ensureQueue(): Promise<Queue>;
  upload(bytes: Buffer, activate: false): Promise<string>;
}

/** Prepare a reviewed build without updating any existing function settings, variables, tiers or active code. */
export async function prepareRelease(
  pin: { project: string; deployment: string; sha256: string },
  project: string,
  bytes: Buffer,
  ops: ReleaseOps,
): Promise<string> {
  if (!pin.project || pin.project !== project) throw new Error('Unexpected Appwrite project.');
  if (createHash('sha256').update(bytes).digest('hex') !== pin.sha256) throw new Error('Release digest mismatch.');
  const checkActive = async () => {
    if (!pin.deployment || await ops.current() !== pin.deployment) throw new Error('Unexpected active API deployment.');
  };
  await checkActive();
  checkQueue(await ops.ensureQueue());
  await checkActive();
  return ops.upload(bytes, false);
}
