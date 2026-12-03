// Watches, in the main process, every message to a window, every answer to a window's call and every
// call a window makes, for any of a list of secrets.

/**
 * Starts the watch. Electron keeps the handlers of ipcMain.handle in a private map; wrapping them is
 * the only place an answer to the window can be read before it is sent. Returns {ok, channels}.
 * Hits name where a secret was seen ("answer to X", "message X", "call X"), never the secret.
 */
export function watchForSecrets(ui, device, secrets) {
  return ui.mainEval(device, ({ ipcMain, webContents }, secrets) => {
    const hits = [];
    const calls = [];
    globalThis.__conduitSecretHits = hits;
    globalThis.__conduitSecretCalls = calls;
    const scan = (where, value) => {
      let text = '';
      try {
        text = JSON.stringify(value, (_k, v) => (ArrayBuffer.isView(v) || (v && v.type === 'Buffer') ? undefined : v)) ?? '';
      } catch {
        text = String(value);
      }
      secrets.forEach((secret, i) => {
        if (text.includes(secret)) hits.push(`${where} (secret ${i + 1})`);
      });
    };
    const handlers = ipcMain._invokeHandlers;
    if (!(handlers instanceof Map)) return { ok: false };
    for (const [channel, fn] of handlers) {
      handlers.set(channel, async (event, ...args) => {
        calls.push(channel);
        scan(`call ${channel}`, args);
        const result = await fn(event, ...args);
        scan(`answer to ${channel}`, result);
        return result;
      });
    }
    for (const wc of webContents.getAllWebContents()) {
      const send = wc.send.bind(wc);
      wc.send = (channel, ...args) => {
        scan(`message ${channel}`, args);
        return send(channel, ...args);
      };
    }
    return { ok: true, channels: handlers.size };
  }, secrets, { label: 'watch IPC for secrets' });
}

/** The channels the window called since the watch started, in order. */
export function secretCalls(ui, device) {
  return ui.mainEval(device, () => [...(globalThis.__conduitSecretCalls ?? [])], null, { label: 'read the watched calls' });
}

/** Where a watched secret was seen so far. */
export function secretHits(ui, device) {
  return ui.mainEval(device, () => [...(globalThis.__conduitSecretHits ?? [])], null, { label: 'read the secret watch' });
}

const PROBE = 'verify_secret_probe';

/**
 * A channel whose answer holds `secret`, for the watch's self-check: register it before the watch
 * starts, then call it and expect a hit. Removed by removeSecretProbe.
 */
export function addSecretProbe(ui, device, secret) {
  return ui.mainEval(device, ({ ipcMain }, { channel, value }) => {
    ipcMain.handle(channel, () => ({ value }));
  }, { channel: PROBE, value: secret }, { label: 'add the secret probe' });
}

export function removeSecretProbe(ui, device) {
  return ui.mainEval(device, ({ ipcMain }, channel) => ipcMain.removeHandler(channel), PROBE, { label: 'remove the secret probe' });
}

/** Calls the probe from the window, as a call that receives a secret would. */
export function callSecretProbe(ui, device) {
  return ui.invoke(device, PROBE, {});
}

export const SECRET_PROBE_CHANNEL = PROBE;
