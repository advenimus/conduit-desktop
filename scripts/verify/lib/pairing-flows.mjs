// Plumbing of the pairing suite on the host side. The app has no host link yet, so a PLACEHOLDER
// probe opens the relay link from inside the device's main process (its own WebSocket, the same
// network path the host link will use) and keeps the frames it receives. The change that builds the
// host side of the remote link replaces the probe with the app's own link; the stand-in relay and
// remote stay.

import { mainEval, waitFor } from './ui.mjs';
import { startStandInRelay } from './pairing-relay.mjs';

/** A stand-in relay for one scenario, closed when the scenario ends (and at run cleanup). */
export async function startScenarioRelay(ctx) {
  const relay = await startStandInRelay();
  const stopAtRunEnd = ctx.run.onCleanup(`close stand-in relay :${relay.port}`, () => relay.close());
  ctx.onClose(`stand-in relay :${relay.port}`, stopAtRunEnd);
  ctx.step(`stand-in relay on ${relay.url}`);
  return relay;
}

/** Opens the probe's link from the device's main process as the host for `account` and `host`. */
export async function joinRelayAsHost(device, relayUrl, { account, host }) {
  const url = new URL(relayUrl);
  url.searchParams.set('account', account);
  url.searchParams.set('host', host);
  url.searchParams.set('role', 'host');
  await mainEval(
    device,
    (_electron, href) =>
      new Promise((resolve, reject) => {
        const socket = new WebSocket(href);
        socket.binaryType = 'arraybuffer';
        const probe = { socket, frames: [] };
        socket.addEventListener('message', (e) => probe.frames.push(Buffer.from(e.data).toString('base64')));
        socket.addEventListener('open', () => {
          globalThis.__cvHostProbe = probe;
          resolve();
        });
        socket.addEventListener('error', () => reject(new Error('the host probe could not reach the relay')));
      }),
    url.href,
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
