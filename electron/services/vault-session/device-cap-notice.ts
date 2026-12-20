/**
 * A device-cap displacement locks every personal vault of this device at once (the server
 * displaces all of the device's rows together). Each vault still soft-locks on its own, but the
 * window gets one overlay and one notice for the lockout: later device-cap events within the
 * window are dropped. Every other event passes.
 */

import type { Clock } from '../sync/host.js';
import type { SessionEmitter, SessionEventMap } from './host.js';

/** Long enough for the slowest vault to hear of it (a heartbeat 30 s apart, then a 15 s final save). */
export const DEVICE_CAP_NOTICE_WINDOW_MS = 2 * 60_000;

type CapChannel = 'vault:session-displacing' | 'vault:session-displaced';

function isCapEvent(channel: keyof SessionEventMap, payload: unknown): channel is CapChannel {
  return (channel === 'vault:session-displacing' || channel === 'vault:session-displaced') && (payload as { reason?: unknown }).reason === 'device_cap';
}

export function oneDeviceCapNotice(inner: SessionEmitter, clock: Clock): SessionEmitter {
  const lastSent = new Map<CapChannel, number>();
  return {
    emit(channel, payload) {
      if (isCapEvent(channel, payload)) {
        const now = clock.now();
        const last = lastSent.get(channel);
        if (last !== undefined && now - last < DEVICE_CAP_NOTICE_WINDOW_MS) return;
        lastSent.set(channel, now);
      }
      inner.emit(channel, payload);
    },
  };
}
