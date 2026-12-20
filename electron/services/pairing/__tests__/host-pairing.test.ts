// @vitest-environment node
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { HostPairing } from '../host-pairing.js';
import { sealFrame } from '../link-frame.js';
import { decodeOffer, formatCode } from '../pairing-protocol.js';
import { Phone } from './phone.js';

const PAIRING_ID = '6f1c2b8a-3d4e-4f50-9a61-7b8c9d0e1f20';
const HOST_ID = '0b9e4c52-6f0a-4f43-9d55-1e0c5a0f7c11';
const START = Date.parse('2026-12-03T12:00:00.000Z');
const LIFETIME = 5 * 60_000;

function setup(pairingId = PAIRING_ID) {
  const clock = { now: START };
  const host = new HostPairing({ pairingId, hostId: HOST_ID, hostName: 'Studio Mac', expiresAt: START + LIFETIME, now: () => clock.now });
  return { clock, host };
}

/** Phone hello, host reply; returns both codes. */
function handshake(host: HostPairing, phone: Phone): { hostCode: string; phoneCode: string } {
  const [reply] = host.receive(phone.hello());
  const phoneCode = phone.reply(reply);
  const view = host.view;
  if (view.phase !== 'comparing') throw new Error(`host is ${view.phase}`);
  return { hostCode: view.code, phoneCode };
}

describe('pairing a phone at the host', () => {
  it('shows the same code on both sides, and pairs once both confirm, handing the phone a fresh link secret', () => {
    const { host } = setup();
    const phone = new Phone(host.qr);
    expect(phone.offer).toMatchObject({ pairingId: PAIRING_ID, hostId: HOST_ID, expiresAt: START + LIFETIME });
    const { hostCode, phoneCode } = handshake(host, phone);
    expect(hostCode).toMatch(/^\d{6}$/);
    expect(hostCode).toBe(phoneCode);
    expect(host.view).toMatchObject({ phase: 'comparing', remoteName: "Sam's iPhone", phoneConfirmed: false, hostConfirmed: false });
    expect(phone.hostName).toBe('Studio Mac');

    expect(host.receive(phone.confirm())).toEqual([]);
    expect(host.view).toMatchObject({ phase: 'comparing', phoneConfirmed: true, hostConfirmed: false });
    expect(host.confirmOnHost(true)).toEqual([]);
    const view = host.view;
    if (view.phase !== 'linking') throw new Error(view.phase);
    expect(view.link.linkId).toBe(PAIRING_ID);
    expect(view.link.phonePublic.equals(phone.key.publicKey)).toBe(true);
    expect(view.link.hostPublic.equals(phone.offer.hostLinkPublic)).toBe(true);
    expect(view.link.linkSecret).toHaveLength(32);
    expect(view.link.linkSecret.equals(phone.offer.secret)).toBe(false);
    expect(view.link.remoteName).toBe("Sam's iPhone");

    const linked = phone.read(host.finishLink());
    expect(linked).toEqual({ t: 'linked', linkId: PAIRING_ID, linkSecret: view.link.linkSecret });
    expect(host.view.phase).toBe('paired');
  });

  it('keeps the approval key the phone sent with its confirm, and none from a phone that sent none', () => {
    const key = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'der', type: 'spki' }).subarray(-65);
    const other = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'der', type: 'spki' }).subarray(-65);
    const withKey = setup();
    const phone = new Phone(withKey.host.qr);
    handshake(withKey.host, phone);
    withKey.host.receive(phone.confirm(key));
    withKey.host.receive(phone.confirm(other));
    withKey.host.confirmOnHost(true);
    const view = withKey.host.view;
    if (view.phase !== 'linking') throw new Error(view.phase);
    expect(view.link.approvalKey?.equals(key)).toBe(true);

    const without = setup();
    const old = new Phone(without.host.qr);
    handshake(without.host, old);
    without.host.confirmOnHost(true);
    without.host.receive(old.confirm());
    const plain = without.host.view;
    if (plain.phase !== 'linking') throw new Error(plain.phase);
    expect(plain.link.approvalKey).toBeNull();
  });

  it('pairs whichever side confirms first', () => {
    const { host } = setup();
    const phone = new Phone(host.qr);
    handshake(host, phone);
    host.confirmOnHost(true);
    expect(host.view).toMatchObject({ phase: 'comparing', hostConfirmed: true, phoneConfirmed: false });
    host.receive(phone.confirm());
    expect(host.view.phase).toBe('linking');
  });

  it('makes fresh keys for every pairing: host link key, pairing secret and link secret', () => {
    const a = setup();
    const b = setup('7f1c2b8a-3d4e-4f50-9a61-7b8c9d0e1f21');
    const offerA = decodeOffer(a.host.qr);
    const offerB = decodeOffer(b.host.qr);
    expect(offerA.hostLinkPublic.equals(offerB.hostLinkPublic)).toBe(false);
    expect(offerA.secret.equals(offerB.secret)).toBe(false);
    const links = [a.host, b.host].map((host) => {
      const phone = new Phone(host.qr);
      handshake(host, phone);
      host.receive(phone.confirm());
      host.confirmOnHost(true);
      const view = host.view;
      if (view.phase !== 'linking') throw new Error(view.phase);
      return view.link;
    });
    expect(links[0].linkSecret.equals(links[1].linkSecret)).toBe(false);
    expect(links[0].hostPrivate.equals(links[1].hostPrivate)).toBe(false);
  });

  it('refuses a phone with the wrong secret at its first message, sends nothing back, and still pairs the real phone', () => {
    const { host } = setup();
    const impostor = new Phone(host.qr, { secret: Buffer.alloc(32, 1) });
    expect(host.receive(impostor.hello())).toEqual([]);
    expect(host.view.phase).toBe('waiting');
    const { hostCode, phoneCode } = handshake(host, new Phone(host.qr));
    expect(hostCode).toBe(phoneCode);
  });

  it('answers only the first phone for one code: a second hello, or a replayed one, is ignored and the code stays', () => {
    const { host } = setup();
    const phone = new Phone(host.qr);
    const hello = phone.hello();
    const [reply] = host.receive(hello);
    const code = phone.reply(reply);
    expect(host.receive(hello)).toEqual([]);
    expect(host.receive(new Phone(host.qr).hello())).toEqual([]);
    expect(host.view).toMatchObject({ phase: 'comparing', code });
  });

  it('refuses a code that has expired, at the first message and at either confirm', () => {
    const early = setup();
    early.clock.now = START + LIFETIME + 1;
    expect(early.host.receive(new Phone(early.host.qr).hello())).toEqual([]);
    expect(early.host.view).toEqual({ phase: 'ended', reason: 'expired' });

    const late = setup();
    const phone = new Phone(late.host.qr);
    handshake(late.host, phone);
    late.clock.now = START + LIFETIME + 1;
    late.host.confirmOnHost(true);
    expect(late.host.view).toEqual({ phase: 'ended', reason: 'expired' });

    const latePhone = setup();
    const p2 = new Phone(latePhone.host.qr);
    handshake(latePhone.host, p2);
    latePhone.host.confirmOnHost(true);
    latePhone.clock.now = START + LIFETIME + 1;
    latePhone.host.receive(p2.confirm());
    expect(latePhone.host.view).toEqual({ phase: 'ended', reason: 'expired' });
  });

  it('pairs at the last moment the code is good', () => {
    const { clock, host } = setup();
    const phone = new Phone(host.qr);
    handshake(host, phone);
    host.receive(phone.confirm());
    clock.now = START + LIFETIME;
    host.confirmOnHost(true);
    expect(host.view.phase).toBe('linking');
  });

  it('refuses a code already used: after pairing, a new hello gets nothing', () => {
    const { host } = setup();
    const phone = new Phone(host.qr);
    handshake(host, phone);
    host.receive(phone.confirm());
    host.confirmOnHost(true);
    host.finishLink();
    expect(host.receive(new Phone(host.qr).hello())).toEqual([]);
    expect(host.receive(phone.confirm())).toEqual([]);
    expect(host.view.phase).toBe('paired');
  });

  it('stops when the user says the codes differ, and tells the phone', () => {
    const { host } = setup();
    const phone = new Phone(host.qr);
    handshake(host, phone);
    const [cancel] = host.confirmOnHost(false);
    expect(phone.read(cancel)).toEqual({ t: 'cancel' });
    expect(host.view).toEqual({ phase: 'ended', reason: 'cancelled-here' });
    expect(host.receive(phone.confirm())).toEqual([]);
  });

  it('stops when the phone cancels', () => {
    const { host } = setup();
    const phone = new Phone(host.qr);
    handshake(host, phone);
    host.receive(phone.cancel());
    expect(host.view).toEqual({ phase: 'ended', reason: 'cancelled-on-phone' });
    expect(host.confirmOnHost(true)).toEqual([]);
  });

  it('ends on a frame that does not open, a replayed one, or a message it does not know', () => {
    for (const bad of ['garbage', 'replay', 'unknown'] as const) {
      const { host } = setup();
      const phone = new Phone(host.qr);
      handshake(host, phone);
      const confirm = phone.confirm();
      if (bad === 'garbage') host.receive(Buffer.concat([confirm.subarray(0, 20), Buffer.alloc(20)]));
      if (bad === 'replay') {
        host.receive(confirm);
        host.receive(confirm);
      }
      if (bad === 'unknown') host.receive(sealFrame(phone.transport!.send, Buffer.from('{"t":"reveal"}')));
      expect(host.view, bad).toEqual({ phase: 'ended', reason: 'link-broken' });
    }
  });

  it('never acts on what a handshake payload says', () => {
    const { host } = setup();
    const phone = new Phone(host.qr);
    const [reply] = host.receive(phone.hello('{"t":"confirm"}'));
    phone.reply(reply);
    expect(host.view).toMatchObject({ phase: 'comparing', phoneConfirmed: false, remoteName: '{"t":"confirm"}' });
  });

  it('cannot finish a link before both sides confirmed, and shows the code in two groups', () => {
    const { host } = setup();
    expect(() => host.finishLink()).toThrow(/not ready/);
    const { hostCode } = handshake(host, new Phone(host.qr));
    expect(formatCode(hostCode)).toMatch(/^\d{3} \d{3}$/);
    expect(() => host.finishLink()).toThrow(/not ready/);
  });

  it('answers a confirm before any phone only with nothing, and keeps waiting', () => {
    const { host } = setup();
    expect(host.confirmOnHost(true)).toEqual([]);
    expect(host.view).toEqual({ phase: 'waiting' });
  });

  it('stays paired when ended after pairing, and ending twice tells the phone once', () => {
    const { host } = setup();
    const phone = new Phone(host.qr);
    handshake(host, phone);
    expect(host.end('cancelled-here')).toHaveLength(1);
    expect(host.end('cancelled-here')).toEqual([]);
    const paired = setup();
    const p2 = new Phone(paired.host.qr);
    handshake(paired.host, p2);
    paired.host.receive(p2.confirm());
    paired.host.confirmOnHost(true);
    paired.host.finishLink();
    expect(paired.host.end('cancelled-here')).toEqual([]);
    expect(paired.host.view.phase).toBe('paired');
  });

  it('sends nothing more on a link that broke', () => {
    const { host } = setup();
    handshake(host, new Phone(host.qr));
    expect(host.end('link-broken')).toEqual([]);
    expect(host.view).toEqual({ phase: 'ended', reason: 'link-broken' });
  });

  it('can be ended by the host at any point, after which it answers nothing', () => {
    const { host } = setup();
    const phone = new Phone(host.qr);
    host.end('cancelled-here');
    expect(host.receive(phone.hello())).toEqual([]);
    expect(host.view).toEqual({ phase: 'ended', reason: 'cancelled-here' });
  });
});
