// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { RelayLink } from '../../../electron/services/relay/relay-link.ts';
import { mintFrom } from './desktop-tokens.ts';
import { openRelaySocket } from '../../../electron/services/relay/relay-socket.ts';
import { createPairingService, type PairingServiceDeps, type PairingWindowView, type RpcResult } from '../../../electron/services/pairing/pairing-service.ts';
import { Phone } from '../../../electron/services/pairing/__tests__/phone.ts';
import { mustOpen, type Opened } from './relay-client.ts';
import { sleep, setUp } from './relay-fixture.ts';

const LIFETIME_MS = 700;

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function until(probe: () => boolean, what: string, timeoutMs = 5_000) {
  const started = Date.now();
  while (!probe()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

/** A computer's pairing service on the real relay, with the backend's rows kept by the test issuer. */
async function computer() {
  const { issuer, relay, base } = await setUp();
  const user = randomUUID();
  const hostId = randomUUID();
  issuer.user(user, { links: [] });
  const views: PairingWindowView[] = [];
  const qrs: string[] = [];
  const serverCalls: string[] = [];
  const paired: string[] = [];
  const rpc = async (fn: string, args: Record<string, unknown>): Promise<RpcResult> => {
    serverCalls.push(fn);
    if (fn === 'pairing_start') {
      const id = randomUUID();
      issuer.links.get(user)!.push({ id, host_id: hostId });
      const now = Date.now();
      return { data: { id, host_id: hostId, expires_at: new Date(now + LIFETIME_MS).toISOString(), server_now: new Date(now).toISOString() }, error: null };
    }
    return { data: { id: args.p_id, status: fn === 'pairing_confirm' ? 'active' : 'removed' }, error: null };
  };
  const deps: PairingServiceDeps = {
    account: () => user,
    rpc,
    hostId: async () => hostId,
    hostName: () => 'Test Mac',
    links: { canKeep: async () => true, add: async () => {}, list: async () => [], remove: async () => {} },
    openLink: ({ hostId: host, linkId, onFrame, onState }) =>
      new RelayLink({
        url: `${base}/link?host=${host}&link=${linkId}&role=host`,
        getToken: () => mintFrom(issuer, user)(linkId),
        openSocket: openRelaySocket,
        onFrame,
        onState,
      }),
    renderQr: (text) => {
      qrs.push(text);
      return text;
    },
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    onResume: () => () => {},
    emit: (view) => void views.push(view),
    onPaired: (account) => void paired.push(account),
  };
  const service = createPairingService(deps);
  cleanups.push(() => service.cancel());
  return { service, relay, base, issuer, user, views, qrs, serverCalls, paired, hostId };
}

/** The phone scans `qr`, joins the relay as the remote of that pairing and says hello once the host is there. */
async function phoneJoins(c: Awaited<ReturnType<typeof computer>>, qr: string) {
  const phone = new Phone(qr);
  const pairingId = phone.offer.pairingId;
  const link = await mustOpen(c.base, { token: c.issuer.token(c.user, pairingId), host: c.hostId, link: pairingId, role: 'remote' });
  cleanups.push(() => link.socket.close());
  await link.nextControl('peer');
  link.socket.send(phone.hello());
  const code = phone.reply(await link.nextFrame(3_000));
  return { phone, link, code };
}

async function bothConfirm(c: Awaited<ReturnType<typeof computer>>, phone: Phone, link: Opened) {
  await until(() => c.service.view().phase === 'comparing', 'the host to show the code');
  await c.service.confirm(true);
  link.socket.send(phone.confirm());
  await until(() => c.service.view().phase === 'paired', 'the host to pair');
  expect(phone.read(await link.nextFrame(3_000))?.t).toBe('linked');
}

describe('a phone that scans the code the host showed after the first one lapsed', () => {
  it('pairs when it joins right after the first code ended', async () => {
    const c = await computer();
    await c.service.start();
    await until(() => c.views.some((v) => v.phase === 'failed' && v.reason === 'expired'), 'the first code to lapse');
    const lapsed = c.qrs.length;

    await c.service.start();
    expect(c.qrs.length).toBe(lapsed + 1);
    const { phone, link, code } = await phoneJoins(c, c.qrs.at(-1)!);

    await until(() => c.service.view().phase === 'comparing', 'the host to show the code');
    expect((c.service.view() as { code: string }).code.replace(/\s/g, '')).toBe(code);
    await bothConfirm(c, phone, link);
    expect(c.paired).toHaveLength(1);
  });

  it('pairs when the host starts again while the first code still shows and the phone scans the new one at once', async () => {
    const c = await computer();
    await c.service.start();
    const first = c.qrs.at(-1)!;
    await c.service.start();
    expect(c.qrs.at(-1)).not.toBe(first);
    const { phone, link } = await phoneJoins(c, c.qrs.at(-1)!);
    await bothConfirm(c, phone, link);
    expect(c.paired).toHaveLength(1);
  });

  it('pairs when the host starts again in the same moment the first code lapses', async () => {
    const c = await computer();
    await c.service.start();
    await until(() => c.views.some((v) => v.phase === 'failed' && v.reason === 'expired'), 'the first code to lapse');
    await c.service.start();
    const { phone, link } = await phoneJoins(c, c.qrs.at(-1)!);
    await bothConfirm(c, phone, link);
    expect(c.relay.stats().dropped).toBe(0);
  });
});
