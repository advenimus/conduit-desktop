export type Role = 'host' | 'remote' | 'lookup';

export interface LinkRequest {
  hostId: string;
  linkId: string;
  role: Role;
  /** A host's or remote's relay token (relay-token.ts), or a lookup's credential (lookup-credential.ts); null when missing or malformed. */
  token: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Both kinds of token: base64url claims and an Ed25519 signature. An Appwrite JWT has three parts and never matches. */
const BEARER_TOKEN = /^Bearer ([A-Za-z0-9_-]{1,1024}\.[A-Za-z0-9_-]{86})$/;

/** Node's HTTP parser already trims header values. */
function bearer(authorization: string | string[] | undefined): string | null {
  if (typeof authorization !== 'string') return null;
  return BEARER_TOKEN.exec(authorization)?.[1] ?? null;
}

/** A request target as a URL; null when it is not one (`//` alone, for one, has no host to read). */
function readUrl(rawUrl: string | undefined): URL | null {
  try {
    return new URL(rawUrl ?? '/', 'http://relay.invalid');
  } catch {
    return null;
  }
}

/** The path of a request target; null when the target is not a URL. */
export function requestPath(rawUrl: string | undefined): string | null {
  return readUrl(rawUrl)?.pathname ?? null;
}

/**
 * Reads a link upgrade: `<base>/link?host=<uuid>&link=<uuid>&role=host|remote|lookup` with the
 * relay token, or for a lookup its credential, as `Authorization: Bearer <token>`. Null when the path
 * or the ids are not a link request. Ids are lowercase uuids, as the backend stores them.
 */
export function parseLinkRequest(rawUrl: string, authorization: string | string[] | undefined, basePath: string): LinkRequest | null {
  const url = readUrl(rawUrl);
  if (url === null || url.pathname !== `${basePath}/link`) return null;
  const hostId = String(url.searchParams.get('host'));
  const linkId = String(url.searchParams.get('link'));
  const role = url.searchParams.get('role');
  if (!UUID.test(hostId) || !UUID.test(linkId)) return null;
  if (role !== 'host' && role !== 'remote' && role !== 'lookup') return null;
  return { hostId, linkId, role, token: bearer(authorization) };
}

export interface RevokeRequest {
  linkId: string;
  token: string | null;
}

/**
 * Reads a request to cut a removed link: `POST <base>/revoke?link=<uuid>` with a relay token for that
 * link as `Authorization: Bearer <token>`. Null when it is not one.
 */
export function parseRevokeRequest(method: string | undefined, rawUrl: string, authorization: string | string[] | undefined, basePath: string): RevokeRequest | null {
  if (method !== 'POST') return null;
  const url = readUrl(rawUrl);
  if (url === null || url.pathname !== `${basePath}/revoke`) return null;
  const linkId = String(url.searchParams.get('link'));
  if (!UUID.test(linkId)) return null;
  return { linkId, token: bearer(authorization) };
}
