// Plumbing of the pairing suite on the host side. Each scenario runs the real relay service
// (lib/relay-service.mjs) against the local Appwrite. The app has no host link yet, so a PLACEHOLDER
// probe opens the relay link from inside the device's main process (its own WebSocket with the
// session header, the same network path the host link will use) and keeps the frames it receives.
// The change that builds the host side of the remote link replaces the probe with the app's own link.

import crypto from 'node:crypto';
import { mainEval, waitFor } from './ui.mjs';
import { startRelayService } from './relay-service.mjs';
import { linkUrl } from './pairing-remote.mjs';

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

/** Opens the probe's link from the device's main process as the host of `link`, with `jwt`. */
export async function joinRelayAsHost(device, relayUrl, { jwt, host, link }) {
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
    { href: linkUrl(relayUrl, { host, link, role: 'host' }), auth: `Bearer ${jwt}` },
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
