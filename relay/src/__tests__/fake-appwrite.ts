import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export const PROJECT = 'relay-test';

/** A JWT shaped like Appwrite's (HS256, userId, sessionId, exp). The signature is never checked here. */
export function testJwt(userId: string, { expiresInSeconds = 900, sessionId = randomUUID() } = {}): string {
  const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  return `${part({ typ: 'JWT', alg: 'HS256' })}.${part({ userId, sessionId, exp })}.${randomUUID().replace(/-/g, '')}`;
}

function claims(jwt: string): { userId: string; exp: number } | null {
  try {
    return JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString());
  } catch {
    return null;
  }
}

export interface Link {
  id: string;
  host_id: string;
}

/**
 * A stand-in for the parts of Appwrite the relay calls: GET /account with a JWT and the api
 * function's relay_access RPC. JWTs are valid when issued here, unrevoked and unexpired. It counts
 * the calls in flight so tests can see the relay's cap.
 */
export class FakeAppwrite {
  private server = http.createServer((req, res) => void this.answer(req, res));
  private issued = new Set<string>();
  readonly plans = new Map<string, boolean>();
  readonly links = new Map<string, Link[]>();
  inFlight = 0;
  peakInFlight = 0;
  accountCalls = 0;
  accessCalls = 0;
  /** Every request, answered or not. */
  requests = 0;
  delayMs = 0;
  down = false;
  private held: (() => void)[] = [];
  holdCalls = false;

  get endpoint(): string {
    return `http://127.0.0.1:${this.port}/v1`;
  }

  get port(): number {
    return (this.server.address() as AddressInfo).port;
  }

  async start(host = '127.0.0.1', port = 0): Promise<this> {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, host, resolve);
    });
    return this;
  }

  async stop(): Promise<void> {
    this.release();
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** A user on a plan with pairing (or not), with links. Returns a fresh JWT for them. */
  user(userId: string, { pairing = true, links = [] as Link[], expiresInSeconds = 900 } = {}): string {
    this.plans.set(userId, pairing);
    this.links.set(userId, links);
    return this.jwtFor(userId, expiresInSeconds);
  }

  jwtFor(userId: string, expiresInSeconds = 900): string {
    const jwt = testJwt(userId, { expiresInSeconds });
    this.issued.add(jwt);
    return jwt;
  }

  revoke(jwt: string): void {
    this.issued.delete(jwt);
  }

  release(): void {
    this.holdCalls = false;
    for (const go of this.held.splice(0)) go();
  }

  private valid(jwt: string | undefined): string | null {
    if (!jwt || !this.issued.has(jwt)) return null;
    const c = claims(jwt);
    return c && c.exp * 1000 > Date.now() ? c.userId : null;
  }

  private async answer(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const body = await new Promise<string>((resolve) => {
      let text = '';
      req.on('data', (c) => (text += c));
      req.on('end', () => resolve(text));
    });
    this.requests += 1;
    this.inFlight += 1;
    this.peakInFlight = Math.max(this.peakInFlight, this.inFlight);
    try {
      if (this.holdCalls) await new Promise<void>((resolve) => this.held.push(resolve));
      if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
      if (this.down) return void res.writeHead(503).end('{"message":"down"}');
      if (req.headers['x-appwrite-project'] !== PROJECT) return void res.writeHead(404).end('{"message":"project"}');
      const uid = this.valid(req.headers['x-appwrite-jwt'] as string | undefined);
      if (req.method === 'GET' && req.url === '/v1/account') {
        this.accountCalls += 1;
        if (!uid) return void res.writeHead(401).end('{"message":"unauthorized"}');
        return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ $id: uid, email: `${uid}@relay.test` }));
      }
      if (req.method === 'POST' && req.url === '/v1/functions/api/executions') {
        this.accessCalls += 1;
        if (!uid) return void res.writeHead(401).end('{"message":"unauthorized"}');
        const request = JSON.parse(JSON.parse(body).body) as { kind: string; fn: string };
        if (request.kind !== 'rpc' || request.fn !== 'relay_access') return void res.writeHead(400).end('{}');
        const data = { pairing_allowed: this.plans.get(uid) ?? false, links: this.links.get(uid) ?? [] };
        return void res
          .writeHead(201, { 'content-type': 'application/json' })
          .end(JSON.stringify({ responseStatusCode: 200, responseBody: JSON.stringify({ data, count: null, error: null }) }));
      }
      res.writeHead(404).end('{}');
    } finally {
      this.inFlight -= 1;
    }
  }
}
