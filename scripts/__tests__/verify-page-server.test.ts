// @vitest-environment node
import { describe, expect, it } from 'vitest';
import net from 'node:net';

type Handler = (req: unknown, res: { writeHead(code: number, headers: object): void; end(body: string): void }) => void;
const { startPageServer, htmlPage } = (await import('../verify/lib/page-server.mjs' as string)) as {
  startPageServer(run: unknown, label: string, handler: Handler): Promise<{ url: string; port: number; stop(): Promise<void> }>;
  htmlPage(html: string, contentType?: string): Handler;
};

const run = { onCleanup: (_label: string, fn: () => Promise<void>) => fn };
const STOP_BOUND_MS = 2_000;

function within<T>(promise: Promise<T>, ms: number): Promise<T | 'still waiting'> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'still waiting'>((resolve) => { timer = setTimeout(() => resolve('still waiting'), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** A connection that sends nothing, as a browser opens one before it has a request for it. */
async function openUnusedConnection(port: number) {
  const socket = net.connect(port, '127.0.0.1');
  await new Promise<void>((resolve, reject) => socket.once('connect', resolve).once('error', reject));
  const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()));
  socket.on('error', () => {});
  return { socket, closed };
}

describe('verify page server', () => {
  it('serves the page', async () => {
    const page = await startPageServer(run, 'stop test page', htmlPage('<p>hello</p>'));
    try {
      const res = await fetch(`${page.url}/any`);
      expect([res.status, res.headers.get('content-type'), await res.text()]).toEqual([200, 'text/html', '<p>hello</p>']);
    } finally {
      await page.stop();
    }
  });

  it('stops while the browser holds a connection it never sent a request on', async () => {
    const page = await startPageServer(run, 'stop test page', htmlPage('<p>hello</p>'));
    const unused = await openUnusedConnection(page.port);
    // A request served after the unused connection was opened means the server has accepted it too.
    expect((await fetch(`${page.url}/`)).status).toBe(200);
    expect(await within(page.stop().then(() => 'stopped'), STOP_BOUND_MS)).toBe('stopped');
    expect(await within(unused.closed.then(() => 'closed'), STOP_BOUND_MS)).toBe('closed');
    unused.socket.destroy();
  });
});
