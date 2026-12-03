export type Role = 'host' | 'remote';

export interface LinkRequest {
  hostId: string;
  linkId: string;
  role: Role;
  jwt: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const MAX_JWT_LENGTH = 4096;

function bearer(authorization: string | string[] | undefined): string | null {
  if (typeof authorization !== 'string') return null;
  const match = /^Bearer (.+)$/.exec(authorization.trim());
  const token = match?.[1] ?? '';
  return token.length <= MAX_JWT_LENGTH && JWT.test(token) ? token : null;
}

/**
 * Reads a link upgrade: `<base>/link?host=<uuid>&link=<uuid>&role=host|remote` with the session as
 * `Authorization: Bearer <jwt>`. Null when the path or the ids are not a link request; `jwt` is null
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
  const hostId = url.searchParams.get('host') ?? '';
  const linkId = url.searchParams.get('link') ?? '';
  const role = url.searchParams.get('role');
  if (!UUID.test(hostId) || !UUID.test(linkId)) return null;
  if (role !== 'host' && role !== 'remote') return null;
  return { hostId, linkId, role, jwt: bearer(authorization) };
}
