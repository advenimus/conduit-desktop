// The two backend questions the relay asks, each with the caller's own session: who is this, and
// what may they connect. The relay holds no key of its own.

export class BackendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackendError';
  }
}

export const UNAUTHORIZED = 'unauthorized' as const;

export interface Access {
  pairingAllowed: boolean;
  /** Link id to host id, for the user's routable links. */
  links: ReadonlyMap<string, string>;
}

export interface Backend {
  /** The user a JWT belongs to, or UNAUTHORIZED when Appwrite refuses it. Throws BackendError otherwise. */
  account(jwt: string): Promise<{ userId: string } | typeof UNAUTHORIZED>;
  access(jwt: string): Promise<Access | typeof UNAUTHORIZED>;
}

export interface BackendOptions {
  endpoint: string;
  project: string;
  functionId: string;
  timeoutMs: number;
  fetch?: typeof fetch;
}

function parseAccess(data: unknown): Access {
  if (typeof data !== 'object' || data === null) throw new BackendError('relay access answer is not an object');
  const { pairing_allowed, links } = data as { pairing_allowed?: unknown; links?: unknown };
  if (typeof pairing_allowed !== 'boolean' || !Array.isArray(links)) throw new BackendError('relay access answer has the wrong shape');
  const map = new Map<string, string>();
  for (const l of links as unknown[]) {
    const { id, host_id } = (l ?? {}) as { id?: unknown; host_id?: unknown };
    if (typeof id !== 'string' || typeof host_id !== 'string') throw new BackendError('relay access link has the wrong shape');
    map.set(id, host_id);
  }
  return { pairingAllowed: pairing_allowed, links: map };
}

export function appwriteBackend(opts: BackendOptions): Backend {
  const doFetch = opts.fetch ?? fetch;
  const call = async (path: string, jwt: string, init: RequestInit = {}): Promise<Response> => {
    try {
      return await doFetch(`${opts.endpoint}${path}`, {
        ...init,
        headers: { 'content-type': 'application/json', 'x-appwrite-project': opts.project, 'x-appwrite-jwt': jwt },
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
    } catch (err) {
      throw new BackendError(`backend unreachable (${err instanceof Error ? err.name : 'error'})`);
    }
  };

  return {
    async account(jwt) {
      const res = await call('/account', jwt);
      if (res.status === 401) return UNAUTHORIZED;
      if (res.status !== 200) throw new BackendError(`account check answered ${res.status}`);
      const body = (await res.json().catch(() => null)) as { $id?: unknown } | null;
      if (typeof body?.$id !== 'string' || body.$id === '') throw new BackendError('account check gave no user');
      return { userId: body.$id };
    },

    async access(jwt) {
      const res = await call(`/functions/${encodeURIComponent(opts.functionId)}/executions`, jwt, {
        method: 'POST',
        body: JSON.stringify({
          body: JSON.stringify({ kind: 'rpc', fn: 'relay_access', args: {} }),
          async: false,
          path: '/',
          method: 'POST',
          headers: { 'content-type': 'application/json' },
        }),
      });
      if (res.status === 401) return UNAUTHORIZED;
      if (res.status !== 201 && res.status !== 200) throw new BackendError(`access check answered ${res.status}`);
      const execution = (await res.json().catch(() => null)) as { responseStatusCode?: unknown; responseBody?: unknown } | null;
      if (execution?.responseStatusCode !== 200 || typeof execution.responseBody !== 'string') {
        throw new BackendError(`access check ran with ${String(execution?.responseStatusCode)}`);
      }
      let parsed: { data?: unknown } | null;
      try {
        parsed = JSON.parse(execution.responseBody) as { data?: unknown } | null;
      } catch {
        throw new BackendError('access check answer is not JSON');
      }
      return parseAccess(parsed?.data);
    },
  };
}
