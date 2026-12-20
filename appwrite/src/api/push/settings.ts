import type { KeyObject } from 'node:crypto';
import { APNS_ORIGIN } from './apns-sender.ts';
import { apnsKey } from './keys.ts';

export interface ApnsSettings {
  origin: string;
  topic: string;
  key: KeyObject;
  keyId: string;
  teamId: string;
}

/**
 * Where the function sends pushes, from its variables: the team's APNs key (`CONDUIT_APNS_KEY`, a
 * secret), its id, the team, the app's bundle id as the topic, and `sandbox` for development builds.
 * Null, and nothing is sent, unless every part is there and sound.
 */
export function apnsSettings(env: Record<string, string | undefined>): ApnsSettings | null {
  const key = apnsKey(env.CONDUIT_APNS_KEY);
  const keyId = env.CONDUIT_APNS_KEY_ID?.trim();
  const teamId = env.CONDUIT_APNS_TEAM_ID?.trim();
  const topic = env.CONDUIT_APNS_TOPIC?.trim();
  const environment = env.CONDUIT_APNS_ENVIRONMENT?.trim() || 'production';
  if (!key || !keyId || !teamId || !topic) return null;
  if (environment !== 'production' && environment !== 'sandbox') return null;
  return { origin: APNS_ORIGIN[environment], topic, key, keyId, teamId };
}
