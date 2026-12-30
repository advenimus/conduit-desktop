import WebSocket from 'ws';

export interface Opened {
  socket: WebSocket;
  frames: Buffer[];
  controls: Record<string, unknown>[];
  closed: Promise<{ code: number; reason: string }>;
  /** Resolves with the next binary frame. */
  nextFrame(timeoutMs?: number): Promise<Buffer>;
  /** Resolves with the next control message of `type`. */
  nextControl(type: string, timeoutMs?: number): Promise<Record<string, unknown>>;
}

export interface Refused {
  status: number;
  retryAfter: string | null;
}

export interface LinkTarget {
  token?: string;
  host: string;
  link: string;
  role: 'host' | 'remote' | 'lookup';
}

function waitUntil<T>(probe: () => T | undefined, timeoutMs: number, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      const got = probe();
      if (got !== undefined) return resolve(got);
      if (Date.now() - started > timeoutMs) return reject(new Error(`timed out waiting for ${what}`));
      setTimeout(tick, 5);
    };
    tick();
  });
}

/** Opens a link socket on the relay at `base` (ws://host:port/v1/relay). */
export function openLink(base: string, target: LinkTarget, extraHeaders: Record<string, string> = {}): Promise<Opened | Refused> {
  const url = new URL(`${base}/link`);
  url.searchParams.set('host', target.host);
  url.searchParams.set('link', target.link);
  url.searchParams.set('role', target.role);
  const headers: Record<string, string> = { ...extraHeaders };
  if (target.token !== undefined) headers.authorization = `Bearer ${target.token}`;
  const socket = new WebSocket(url, { headers });
  const frames: Buffer[] = [];
  const controls: Record<string, unknown>[] = [];
  let frameCursor = 0;
  const controlCursors = new Map<string, number>();
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    socket.on('close', (code, reason) => resolve({ code, reason: reason.toString() })),
  );
  socket.on('error', () => {});
  socket.on('message', (data, isBinary) => {
    if (isBinary) frames.push(data as Buffer);
    else controls.push(JSON.parse(data.toString()));
  });
  const opened: Opened = {
    socket,
    frames,
    controls,
    closed,
    nextFrame: (timeoutMs = 2_000) =>
      waitUntil(() => (frameCursor < frames.length ? frames[frameCursor++] : undefined), timeoutMs, 'a frame'),
    nextControl: (type, timeoutMs = 2_000) =>
      waitUntil(
        () => {
          const from = controlCursors.get(type) ?? 0;
          const index = controls.findIndex((c, i) => i >= from && c.type === type);
          if (index < 0) return undefined;
          controlCursors.set(type, index + 1);
          return controls[index];
        },
        timeoutMs,
        `a ${type} message`,
      ),
  };
  return new Promise((resolve, reject) => {
    socket.once('open', () => resolve(opened));
    socket.once('unexpected-response', (_req, res) => {
      resolve({ status: res.statusCode ?? 0, retryAfter: (res.headers['retry-after'] as string | undefined) ?? null });
      res.resume();
      socket.terminate();
    });
    socket.once('error', (err) => reject(err));
  });
}

export function isOpen(r: Opened | Refused): r is Opened {
  return 'socket' in r;
}

export async function mustOpen(base: string, target: LinkTarget): Promise<Opened> {
  const r = await openLink(base, target);
  if (!isOpen(r)) throw new Error(`the relay refused the link with ${r.status}`);
  return r;
}
