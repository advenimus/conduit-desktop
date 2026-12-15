// Plumbing of the pairing suite on the host side. Each scenario runs the real relay service
// (lib/relay-service.mjs) against the local Appwrite. Pairing runs in the app itself: Settings,
// Remotes, Pair your phone, with the QR code read off the screen. For the relay-only scenarios a
// probe opens a relay link from inside the device's main process (its own WebSocket with the
// session header) and keeps the frames it receives, on a link the app itself does not serve.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import jsqr from 'jsqr';
import { createVault, signIn, waitForScreen } from './flows.mjs';
import { vaultAt } from './scenario-helpers.mjs';
import { clickText, mainEval, waitFor, withTimeout } from './ui.mjs';
import { openSettings } from './settings-flows.mjs';
import { startRelayService } from './relay-service.mjs';
import { linkUrl } from './pairing-remote.mjs';

const jsQR = jsqr.default ?? jsqr;
const PAIR_DIALOG = '[data-cv-pair-remote]';
export const HOST_VAULT_PASSWORD = 'Correct-Horse-9';

/** The real relay for one scenario, stopped when the scenario ends (and at run cleanup). */
export async function startScenarioRelay(ctx, env = {}) {
  const relay = await startRelayService(ctx.run, env);
  ctx.onClose(`relay :${relay.port}`, relay.stop);
  ctx.step(`relay on ${relay.url} (pid ${relay.pid})`);
  return relay;
}

/**
 * A pairing row for `user` as the backend keeps it: a link id the relay routes by and the host it
 * belongs to. `status` is active unless told otherwise. Written as the service, since creating
 * pairings belongs to the pairing change. Returns { link, host }.
 */
export async function pairedLink(ctx, user, { host = crypto.randomUUID(), status = 'active', expiresAt = null } = {}) {
  const link = crypto.randomUUID();
  await ctx.insertRows('pairings', { id: link, user_id: user.id, host_id: host, status, expires_at: expiresAt });
  return { link, host };
}

/** Opens the probe's link from the device's main process as the host of `link`, with the relay token `token`. */
export async function joinRelayAsHost(device, relayUrl, { token, host, link }) {
  await mainEval(
    device,
    (_electron, { href, auth }) =>
      new Promise((resolve, reject) => {
        const socket = new WebSocket(href, { headers: { authorization: auth } });
        socket.binaryType = 'arraybuffer';
        const probe = { socket, frames: [] };
        socket.addEventListener('message', (e) => {
          if (typeof e.data !== 'string') probe.frames.push(Buffer.from(e.data).toString('base64'));
        });
        socket.addEventListener('open', () => {
          globalThis.__cvHostProbe = probe;
          resolve();
        });
        socket.addEventListener('error', () => reject(new Error('the host probe could not join the relay')));
      }),
    { href: linkUrl(relayUrl, { host, link, role: 'host' }), auth: `Bearer ${token}` },
    { label: 'host probe joins the relay' },
  );
}

/** Every frame the probe received so far, as bytes. */
export async function hostFrames(device) {
  const frames = await mainEval(device, () => globalThis.__cvHostProbe?.frames ?? null, undefined, { label: 'host probe frames' });
  if (frames === null) throw new Error(`${device.name}: the host probe has not joined the relay`);
  return frames.map((b64) => new Uint8Array(Buffer.from(b64, 'base64')));
}

/** Waits until the probe holds `count` frames and returns them. */
export function waitForHostFrames(device, count, { timeoutMs = 5_000 } = {}) {
  return waitFor(async () => {
    const frames = await hostFrames(device);
    return frames.length >= count ? frames : null;
  }, { timeoutMs, label: `${count} frame(s) at the host probe` });
}

export function hostSend(device, bytes) {
  return mainEval(
    device,
    (_electron, b64) => globalThis.__cvHostProbe.socket.send(Buffer.from(b64, 'base64')),
    Buffer.from(bytes).toString('base64'),
    { label: 'host probe sends' },
  );
}

export function leaveRelay(device) {
  return mainEval(device, () => {
    globalThis.__cvHostProbe?.socket.close();
    delete globalThis.__cvHostProbe;
  }, undefined, { label: 'host probe leaves the relay' });
}

/** The relay's health answer: { status, sockets, links, ... }. */
export async function relayHealth(relay) {
  return (await fetch(`${relay.http}/health`)).json();
}

/**
 * A signed-in host whose app reaches `relay`, with a new vault open (Settings opens from the
 * workspace). `env` adds launch variables (for example CV_CLOCK).
 */
export async function launchHost(ctx, name, relay, user, { env = {}, settings } = {}) {
  const device = await ctx.launchDevice(name, { env: { ...env, CONDUIT_DEV_RELAY_URL: relay.url }, ...(settings ? { settings } : {}) });
  await waitForScreen(device, 'auth');
  await signIn(device, user);
  await createVault(device, vaultAt(ctx, name), HOST_VAULT_PASSWORD);
  return device;
}

/** What the pair dialog shows: its phase, and the code when it shows one. */
export function pairDialogState(device) {
  return withTimeout(
    device.page.evaluate((root) => {
      const dialog = document.querySelector(root);
      if (!dialog) return null;
      return {
        phase: dialog.querySelector('[data-cv-pairing-phase]')?.getAttribute('data-cv-pairing-phase') ?? null,
        code: dialog.querySelector('[data-cv-pairing-code]')?.textContent?.trim() ?? null,
        text: dialog.textContent ?? '',
      };
    }, PAIR_DIALOG),
    10_000,
    `${device.name}: read the pair dialog`,
  );
}

export function waitForPairPhase(device, phase, { timeoutMs = 15_000 } = {}) {
  return waitFor(async () => {
    const state = await pairDialogState(device);
    return state?.phase === phase ? state : null;
  }, { timeoutMs, label: `${device.name}: pair dialog shows ${phase}` });
}

/** Reads the QR code off the screen as a phone camera would: the picture's pixels, decoded. */
export async function scanQr(device) {
  const image = await withTimeout(
    device.page.evaluate(async (root) => {
      const img = document.querySelector(`${root} img[data-cv-pairing-qr]`);
      if (!img) return null;
      await img.decode();
      const size = 400;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, size, size);
      g.drawImage(img, 20, 20, size - 40, size - 40);
      return Array.from(g.getImageData(0, 0, size, size).data);
    }, PAIR_DIALOG),
    10_000,
    `${device.name}: read the QR code picture`,
  );
  if (!image) throw new Error(`${device.name}: the pair dialog shows no QR code`);
  const size = Math.sqrt(image.length / 4);
  const text = jsQR(Uint8ClampedArray.from(image), size, size)?.data ?? null;
  if (!text) throw new Error(`${device.name}: the QR code on screen does not scan`);
  return text;
}

/** Settings, Paired phones, Pair your phone; returns the QR code's text as scanned off the screen. */
export async function showPairingCode(device) {
  await openSettings(device, 'remotes');
  await clickText(device, 'Pair your phone', { exact: true });
  await waitForPairPhase(device, 'showing');
  return scanQr(device);
}

/** Answers "Does your phone show the same code?" at the host. */
export function answerAtHost(device, match) {
  return clickText(device, match ? 'Codes match' : 'They differ', { exact: true, selector: `${PAIR_DIALOG} button` });
}

export function closePairDialog(device, label = 'Cancel') {
  return clickText(device, label, { exact: true, selector: `${PAIR_DIALOG} button` });
}

/** The pairing row on the server, as the service sees it. */
export async function pairingRow(ctx, id) {
  const [row] = await ctx.rows('pairings', { id });
  return row ?? null;
}

/** The files the host keeps for pairing (its data folder's pairing/), with their bytes. */
export function pairingFiles(device) {
  const dir = path.join(device.dataDir, 'pairing');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).map((name) => ({ name, bytes: fs.readFileSync(path.join(dir, name)) }));
}
