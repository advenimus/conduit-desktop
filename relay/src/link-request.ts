export type Role = 'host' | 'remote' | 'lookup';

export interface LinkRequest {
  hostId: string;
  linkId: string;
  role: Role;
  jwt: string | null;
  /** A lookup's credential (lookup-credential.ts); only on a lookup, which never carries a session. */
  credential?: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BEARER_JWT = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;
const MAX_JWT_LENGTH = 4096;
const BEARER_CREDENTIAL = /^Bearer ([A-Za-z0-9_-]{1,1100}\.[A-Za-z0-9_-]{1,100})$/;

/** Node's HTTP parser already trims header values. */
function bearer(authorization: string | string[] | undefined): string | null {
  if (typeof authorization !== 'string') return null;
  const token = BEARER_JWT.exec(authorization)?.[1];
  return token !== undefined && token.length <= MAX_JWT_LENGTH ? token : null;
}

/**
 * Reads a link upgrade: `<base>/link?host=<uuid>&link=<uuid>&role=host|remote|lookup` with the
 * session as `Authorization: Bearer <jwt>`, or for a lookup its credential in its place. Null when the path or the ids are not a link request; `jwt` is null
 * when the session is missing or malformed. Ids are lowercase uuids, as the backend stores them.
 */
export function parseLinkRequest(rawUrl: string, authorization: string | string[] | undefined, basePath: string): LinkRequest | null {
  let url: URL;
  try {
    url = new URL(rawUrl, 'http://relay.invalid');
  } catch {
    return null;
  }
  if (url.pathname !== `${basePath}/link`) return null;
  const hostId = String(url.searchParams.get('host'));
  const linkId = String(url.searchParams.get('link'));
  const role = url.searchParams.get('role');
  if (!UUID.test(hostId) || !UUID.test(linkId)) return null;
  if (role === 'lookup') {
    const credential = typeof authorization === 'string' ? (BEARER_CREDENTIAL.exec(authorization)?.[1] ?? null) : null;
    return { hostId, linkId, role, jwt: null, credential };
  }
  if (role !== 'host' && role !== 'remote') return null;
  return { hostId, linkId, role, jwt: bearer(authorization) };
}

export interface RevokeRequest {
  linkId: string;
  jwt: string | null;
}

/**
 * Reads a request to cut a removed link: `POST <base>/revoke?link=<uuid>` with the session as
 * `Authorization: Bearer <jwt>`. Null when it is not one.
 */
export function parseRevokeRequest(method: string | undefined, rawUrl: string, authorization: string | string[] | undefined, basePath: string): RevokeRequest | null {
  if (method !== 'POST') return null;
  let url: URL;
  try {
    url = new URL(rawUrl, 'http://relay.invalid');
  } catch {
    return null;
  }
  if (url.pathname !== `${basePath}/revoke`) return null;
  const linkId = String(url.searchParams.get('link'));
  if (!UUID.test(linkId)) return null;
  return { linkId, jwt: bearer(authorization) };
}
