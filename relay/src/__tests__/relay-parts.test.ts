// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createAccessCache } from '../access-cache.ts';
import { type Access, appwriteBackend, BackendError, UNAUTHORIZED } from '../appwrite.ts';
import { BusyError, createCallLimiter } from '../call-limiter.ts';
import { createRevokedLinks } from '../revoked-links.ts';
import { keyedBuckets, tokenBucket } from '../token-bucket.ts';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('the cap on backend calls', () => {
  it('runs up to the cap at once, queues the rest in order, and refuses past the queue', async () => {
    const limiter = createCallLimiter(2, 1);
    const gates = [deferred<string>(), deferred<string>(), deferred<string>()];
    const started: number[] = [];
    const runs = gates.map((g, i) => limiter.run(() => (started.push(i), g.promise)));
    await tick();
    expect(started).toEqual([0, 1]);
    expect([limiter.active, limiter.waiting]).toEqual([2, 1]);
    await expect(limiter.run(async () => 'late')).rejects.toBeInstanceOf(BusyError);

    gates[0]!.resolve('a');
    await tick();
    expect(started).toEqual([0, 1, 2]);
    expect([limiter.active, limiter.waiting]).toEqual([2, 0]);
    gates[1]!.reject(new Error('boom'));
    gates[2]!.resolve('c');
    expect(await Promise.allSettled(runs)).toEqual([
      { status: 'fulfilled', value: 'a' },
      { status: 'rejected', reason: new Error('boom') },
      { status: 'fulfilled', value: 'c' },
    ]);
    expect([limiter.active, limiter.waiting]).toEqual([0, 0]);
  });

  it('never lets a new call slip past a waiting one when a slot frees', async () => {
    const limiter = createCallLimiter(1, 5);
    let running = 0;
    let peak = 0;
    const call = async () => {
      running += 1;
      peak = Math.max(peak, running);
      await tick();
      running -= 1;
    };
    const first = limiter.run(call);
    const queued = limiter.run(call);
    await first;
    const late = limiter.run(call);
    await Promise.all([queued, late]);
    expect(peak).toBe(1);
  });

  it('refuses at once when there is no queue', async () => {
    const limiter = createCallLimiter(1, 0);
    const g = deferred<void>();
    const first = limiter.run(() => g.promise);
    await expect(limiter.run(async () => undefined)).rejects.toThrow('too many backend calls waiting');
    g.resolve();
    await first;
    await expect(limiter.run(async () => 'ok')).resolves.toBe('ok');
  });
});

describe('the handshake budget of a link', () => {
  it('allows a burst, then one per refill interval, and never saves up past the burst', () => {
    let t = 1_000;
    const bucket = tokenBucket(2, 100, () => t);
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, false]);
    t += 99;
    expect(bucket.take()).toBe(false);
    t += 1;
    expect([bucket.take(), bucket.take()]).toEqual([true, false]);
    t += 250;
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, false]);
    t += 10_000;
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, false]);
    t += 50;
    expect(bucket.take()).toBe(false);
    t += 50;
    expect(bucket.take()).toBe(true);
  });

  it('carries part of a refill interval over to the next token', () => {
    let t = 0;
    const bucket = tokenBucket(3, 100, () => t);
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, true]);
    t = 150;
    expect(bucket.take()).toBe(true);
    t = 200;
    expect(bucket.take()).toBe(true);
    t = 260;
    expect(bucket.take()).toBe(false);
    t = 300;
    expect(bucket.take()).toBe(true);
  });

  it('starts counting a refill from the moment a full bucket is first used', () => {
    let t = 0;
    const bucket = tokenBucket(1, 100, () => t);
    t = 1_000;
    expect(bucket.take()).toBe(true);
    t = 1_099;
    expect(bucket.take()).toBe(false);
    t = 1_100;
    expect(bucket.take()).toBe(true);
  });
});

const access = (allowed: boolean, links: [string, string][]): Access => ({ pairingAllowed: allowed, links: new Map(links) });

describe('a budget per user', () => {
  it("gives each key its own burst, refills it, and forgets a key once its bucket would be full again", () => {
    let t = 0;
    const b = keyedBuckets(2, 100, () => t);
    expect([b.take('u'), b.take('u'), b.take('u'), b.take('v')]).toEqual([true, true, false, true]);
    t = 100;
    expect([b.take('u'), b.take('u')]).toEqual([true, false]);
    t = 199;
    b.sweep();
    expect(b.size).toBe(2);
    t = 200;
    b.sweep();
    expect(b.size).toBe(1);
    t = 300;
    b.sweep();
    expect(b.size).toBe(0);
    expect([b.take('u'), b.take('u'), b.take('u')]).toEqual([true, true, false]);
  });
});

describe('the links cut because they were removed', () => {
  it("remembers a cut link per user for a while, apart from other users' links", () => {
    let t = 0;
    const r = createRevokedLinks({ keepMs: 1_000, now: () => t });
    r.add('u', 'l1');
    t = 500;
    r.add('v', 'l2');
    expect([r.has('u', 'l1'), r.has('v', 'l1'), r.has('u', 'l2'), r.has('v', 'l2')]).toEqual([true, false, false, true]);
    t = 999;
    r.sweep();
    expect(r.size).toBe(2);
    t = 1_000;
    r.sweep();
    expect([r.has('u', 'l1'), r.has('v', 'l2'), r.size]).toEqual([false, true, 1]);
  });
});

describe("the cache of each user's plan and links", () => {
  function cache(ttlMs = 1_000, missRefreshMs = 100, missBurst = 2) {
    let t = 0;
    const loads: string[] = [];
    let next: Access | typeof UNAUTHORIZED = access(true, [['l1', 'h1']]);
    const c = createAccessCache({
      ttlMs,
      missRefreshMs,
      missBurst,
      now: () => t,
      load: async (jwt) => (loads.push(jwt), next === UNAUTHORIZED ? next : { ...next }),
    });
    return {
      c,
      loads,
      at: (ms: number) => (t = ms),
      answer: (a: Access | typeof UNAUTHORIZED) => (next = a),
    };
  }

  it('reuses an answer for its ttl, then asks again', async () => {
    const k = cache();
    await k.c.lookup('u', 'j1', 'l1');
    k.at(999);
    await k.c.lookup('u', 'j2', 'l1');
    expect(k.loads).toEqual(['j1']);
    k.at(1_000);
    await k.c.lookup('u', 'j3', 'l1');
    expect(k.loads).toEqual(['j1', 'j3']);
  });

  it('asks afresh for a link the kept answer lacks, so a link paired after that answer is found at once', async () => {
    const k = cache();
    await k.c.lookup('u', 'j1', 'l1');
    k.answer(access(true, [['l1', 'h1'], ['new', 'h1']]));
    k.at(1);
    expect(((await k.c.lookup('u', 'j2', 'new')) as Access).links.get('new')).toBe('h1');
    expect(((await k.c.lookup('u', 'j3', 'new')) as Access).links.get('new')).toBe('h1');
    expect(k.loads).toEqual(['j1', 'j2']);
  });

  it('takes an answer asked after the lookup began as final, and asks no more for that miss', async () => {
    const k = cache();
    expect(((await k.c.lookup('u', 'j1', 'gone')) as Access).links.has('gone')).toBe(false);
    expect(k.loads).toEqual(['j1']);
  });

  it('asks about unknown links a few times per user, then once per miss interval, and is busy past that', async () => {
    const k = cache(10_000, 100, 2);
    await k.c.lookup('u', 'j1', 'l1');
    await k.c.lookup('u', 'j2', 'x1');
    await k.c.lookup('u', 'j3', 'x2');
    await expect(k.c.lookup('u', 'j4', 'x3')).rejects.toBeInstanceOf(BusyError);
    expect(((await k.c.lookup('u', 'j5', 'l1')) as Access).links.has('l1')).toBe(true);
    await k.c.lookup('v', 'j6', 'l1');
    await k.c.lookup('v', 'j7', 'x1');
    k.at(99);
    await expect(k.c.lookup('u', 'j8', 'x4')).rejects.toBeInstanceOf(BusyError);
    k.at(100);
    await k.c.lookup('u', 'j9', 'x5');
    await expect(k.c.lookup('u', 'j10', 'x6')).rejects.toBeInstanceOf(BusyError);
    expect(k.loads).toEqual(['j1', 'j2', 'j3', 'j6', 'j7', 'j9']);
  });

  it('asks about every unknown link when the miss interval is zero', async () => {
    const k = cache(10_000, 0, 1);
    await k.c.lookup('u', 'j1', 'l1');
    for (let i = 0; i < 5; i += 1) await k.c.lookup('u', `m${i}`, `x${i}`);
    expect(k.loads).toHaveLength(6);
  });

  it('never takes a call begun before the lookup as proof a link is unknown, and lets misses waiting together share one fresh call', async () => {
    const answers: ((a: Access) => void)[] = [];
    const jwts: string[] = [];
    const c = createAccessCache({
      ttlMs: 1_000,
      missRefreshMs: 100,
      missBurst: 1,
      now: () => 0,
      load: (jwt) => (jwts.push(jwt), new Promise<Access>((r) => answers.push(r))),
    });
    const early = c.lookup('u', 'j1', 'l1');
    const a = c.lookup('u', 'j2', 'new');
    const b = c.lookup('u', 'j3', 'new2');
    expect(jwts).toEqual(['j1']);
    answers[0]!(access(true, [['l1', 'h1']]));
    await early;
    await Promise.resolve();
    await Promise.resolve();
    expect(jwts).toEqual(['j1', 'j2']);
    answers[1]!(access(true, [['l1', 'h1'], ['new', 'h2'], ['new2', 'h3']]));
    expect(((await a) as Access).links.get('new')).toBe('h2');
    expect(((await b) as Access).links.get('new2')).toBe('h3');
    expect(jwts).toEqual(['j1', 'j2']);
  });

  it('starts a fresh call for a miss while an older one is still out, and lets a lookup that waited on the older one share it', async () => {
    const answers: ((a: Access) => void)[] = [];
    const c = createAccessCache({ ttlMs: 1_000, missRefreshMs: 100, missBurst: 1, now: () => 0, load: () => new Promise<Access>((r) => answers.push(r)) });
    void c.lookup('u', 'j1', 'l1');
    const waited = c.lookup('u', 'j2', 'new');
    const fresh = c.reload('u', 'j3');
    answers[1]!(access(true, [['l1', 'h1']]));
    await fresh;
    const miss = c.lookup('u', 'j4', 'new');
    expect(answers).toHaveLength(3);
    answers[0]!(access(true, [['l1', 'h1']]));
    await new Promise((r) => setTimeout(r, 0));
    expect(answers).toHaveLength(3);
    answers[2]!(access(true, [['l1', 'h1'], ['new', 'h1']]));
    expect(((await miss) as Access).links.has('new')).toBe(true);
    expect(((await waited) as Access).links.has('new')).toBe(true);
  });

  it('never shares a call already out when a lookup misses, and counts each fresh ask', async () => {
    const answers: ((a: Access) => void)[] = [];
    const c = createAccessCache({ ttlMs: 1_000, missRefreshMs: 100, missBurst: 2, now: () => 0, load: () => new Promise<Access>((r) => answers.push(r)) });
    const first = c.lookup('u', 'j1', 'l1');
    answers[0]!(access(true, [['l1', 'h1']]));
    await first;
    const x = c.lookup('u', 'j2', 'x');
    const added = c.lookup('u', 'j3', 'new');
    expect(answers).toHaveLength(3);
    answers[1]!(access(true, [['l1', 'h1']]));
    answers[2]!(access(true, [['l1', 'h1'], ['new', 'h1']]));
    expect(((await added) as Access).links.has('new')).toBe(true);
    expect(((await x) as Access).links.has('x')).toBe(false);
    await expect(c.lookup('u', 'j4', 'y')).rejects.toBeInstanceOf(BusyError);
  });

  it('keeps users apart and shares one call between lookups of the same user at the same time', async () => {
    const k = cache();
    const [a, b, c] = await Promise.all([k.c.lookup('u', 'j1', 'l1'), k.c.lookup('u', 'j2', 'l1'), k.c.lookup('v', 'j3', 'l1')]);
    expect(a).toBe(b);
    expect(c).not.toBe(a);
    expect(k.loads).toEqual(['j1', 'j3']);
    expect(k.c.size).toBe(2);
  });

  it('never keeps a refused session, and asks again after a failed call', async () => {
    const k = cache();
    k.answer(UNAUTHORIZED);
    expect(await k.c.lookup('u', 'j1', 'l1')).toBe(UNAUTHORIZED);
    expect(k.c.size).toBe(0);
    const failing = createAccessCache({ ttlMs: 1_000, missRefreshMs: 0, missBurst: 1, now: () => 0, load: async () => Promise.reject(new BackendError('down')) });
    await expect(failing.lookup('u', 'j', 'l')).rejects.toThrow('down');
    await expect(failing.lookup('u', 'j', 'l')).rejects.toThrow('down');
    k.answer(access(true, []));
    await k.c.lookup('u', 'j2', 'l1');
    expect(k.loads).toEqual(['j1', 'j2']);
  });

  it('asks again at once on a reload, keeps that answer, and never lets an older answer that comes later replace it', async () => {
    let t = 0;
    const answers: ((a: Access) => void)[] = [];
    const c = createAccessCache({ ttlMs: 1_000, missRefreshMs: 100, missBurst: 1, now: () => t, load: () => new Promise<Access>((r) => answers.push(r)) });
    const old = c.lookup('u', 'j1', 'l1');
    const fresh = c.reload('u', 'j2');
    expect(answers).toHaveLength(2);
    answers[1]!(access(true, [['l2', 'h1']]));
    await fresh;
    answers[0]!(access(true, [['l1', 'h1']]));
    expect(((await old) as Access).links.has('l1')).toBe(true);
    t = 50;
    expect(((await c.lookup('u', 'j3', 'l2')) as Access).links.has('l1')).toBe(false);
    expect(answers).toHaveLength(2);
  });

  it('reloads even while an answer is fresh, and keeps no refused session', async () => {
    const k = cache();
    await k.c.lookup('u', 'j1', 'l1');
    k.answer(access(true, [['l2', 'h1']]));
    expect(((await k.c.reload('u', 'j2')) as Access).links.has('l1')).toBe(false);
    expect(((await k.c.lookup('u', 'j3', 'l2')) as Access).links.has('l1')).toBe(false);
    expect(k.loads).toEqual(['j1', 'j2']);
    k.answer(UNAUTHORIZED);
    expect(await k.c.reload('v', 'j4')).toBe(UNAUTHORIZED);
    expect(k.c.size).toBe(1);
  });

  it('drops answers once they are past the ttl', async () => {
    const k = cache();
    await k.c.lookup('u', 'j1', 'l1');
    k.at(500);
    await k.c.lookup('v', 'j2', 'l1');
    k.at(999);
    k.c.sweep();
    expect(k.c.size).toBe(2);
    k.at(1_000);
    k.c.sweep();
    expect(k.c.size).toBe(1);
    k.at(1_500);
    k.c.sweep();
    expect(k.c.size).toBe(0);
  });
});

describe('the backend questions', () => {
  function backend(reply: (url: string, init: RequestInit) => Response | Promise<Response>) {
    const calls: { url: string; init: RequestInit }[] = [];
    const b = appwriteBackend({
      endpoint: 'http://aw.test/v1',
      project: 'p1',
      functionId: 'api',
      timeoutMs: 1_000,
      fetch: (async (url: string, init: RequestInit) => (calls.push({ url, init }), reply(url, init))) as typeof fetch,
    });
    return { b, calls };
  }
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const execution = (status: number, data: unknown, responseStatusCode = 200) =>
    json(status, { responseStatusCode, responseBody: JSON.stringify({ data, count: null, error: null }) });

  it("asks who a JWT belongs to with the caller's own JWT and the project", async () => {
    const { b, calls } = backend(() => json(200, { $id: 'u1' }));
    expect(await b.account('jwt-1')).toEqual({ userId: 'u1' });
    expect(calls[0]!.url).toBe('http://aw.test/v1/account');
    expect(calls[0]!.init.headers).toEqual({ 'content-type': 'application/json', 'x-appwrite-project': 'p1', 'x-appwrite-jwt': 'jwt-1' });
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('tells a refused JWT from a backend in trouble', async () => {
    expect(await backend(() => json(401, {})).b.account('j')).toBe(UNAUTHORIZED);
    for (const reply of [() => json(500, {}), () => json(500, { $id: 'u1' }), () => json(200, {}), () => json(200, { $id: '' }), () => new Response('nope', { status: 200 })]) {
      await expect(backend(reply).b.account('j')).rejects.toBeInstanceOf(BackendError);
    }
    await expect(backend(() => Promise.reject(new TypeError('fetch failed'))).b.account('j')).rejects.toThrow('backend unreachable (TypeError)');
  });

  it("runs the relay_access rpc through the api function as the caller and reads the plan and links", async () => {
    const { b, calls } = backend(() => execution(201, { pairing_allowed: true, links: [{ id: 'l1', host_id: 'h1' }] }));
    const got = await b.access('jwt-2');
    expect(got).not.toBe(UNAUTHORIZED);
    expect(got !== UNAUTHORIZED && [got.pairingAllowed, [...got.links]]).toEqual([true, [['l1', 'h1']]]);
    expect(calls[0]!.url).toBe('http://aw.test/v1/functions/api/executions');
    expect(calls[0]!.init.method).toBe('POST');
    expect((calls[0]!.init.headers as Record<string, string>)['x-appwrite-jwt']).toBe('jwt-2');
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body).toMatchObject({ async: false, path: '/', method: 'POST', headers: { 'content-type': 'application/json' } });
    expect(JSON.parse(body.body)).toEqual({ kind: 'rpc', fn: 'relay_access', args: {} });
    const sync = await backend(() => execution(200, { pairing_allowed: false, links: [] })).b.access('j');
    expect(sync !== UNAUTHORIZED && sync.pairingAllowed).toBe(false);
  });

  it('refuses a JWT the function will not run for, and treats any odd answer as trouble', async () => {
    expect(await backend(() => json(401, {})).b.access('j')).toBe(UNAUTHORIZED);
    const odd = [
      () => json(500, {}),
      () => execution(500, { pairing_allowed: true, links: [] }),
      () => execution(201, { pairing_allowed: true, links: [] }, 500),
      () => json(201, { responseStatusCode: 200, responseBody: 'null' }),
      () => json(201, { responseStatusCode: 200, responseBody: 'not json' }),
      () => json(201, { responseStatusCode: 200, responseBody: 5 }),
      () => new Response('nope', { status: 201 }),
      () => execution(201, null),
      () => execution(201, { pairing_allowed: 'yes', links: [] }),
      () => execution(201, { pairing_allowed: true }),
      () => execution(201, { pairing_allowed: true, links: [{ id: 'l1' }] }),
      () => execution(201, { pairing_allowed: true, links: [{ host_id: 'h1' }] }),
      () => execution(201, { pairing_allowed: true, links: [null] }),
    ];
    for (const reply of odd) await expect(backend(reply).b.access('j')).rejects.toBeInstanceOf(BackendError);
  });
});
