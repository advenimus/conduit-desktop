/**
 * A request for the team key lasts the same short time everywhere: the new device drops its
 * temporary key then, the approving computer stops approving, and the server's row runs out.
 */

export const DEVICE_AUTH_LIFE_MS = 10 * 60 * 1000;

interface Held {
  readonly userId: string;
  readonly key: Buffer;
  readonly until: number;
  readonly timer: ReturnType<typeof setTimeout>;
}

/** One private key per request this device made, in memory only, dropped when the request runs out. */
export class DeviceRequestKeys {
  private readonly held = new Map<string, Held>();

  hold(requestId: string, userId: string, key: Buffer): void {
    this.drop(requestId);
    const timer = setTimeout(() => this.drop(requestId), DEVICE_AUTH_LIFE_MS);
    timer.unref?.();
    this.held.set(requestId, { userId, key: Buffer.from(key), until: Date.now() + DEVICE_AUTH_LIFE_MS, timer });
  }

  /** The request's key, or null once it ran out or for another account. Timers stop while the computer sleeps, so the time is checked too. */
  keyOf(requestId: string, userId: string): Buffer | null {
    const held = this.held.get(requestId);
    if (!held || held.userId !== userId) return null;
    if (Date.now() < held.until) return held.key;
    this.drop(requestId);
    return null;
  }

  drop(requestId: string): void {
    const held = this.held.get(requestId);
    if (!held) return;
    clearTimeout(held.timer);
    held.key.fill(0);
    this.held.delete(requestId);
  }
}

/** When this computer first saw each request of another device, by its own clock. */
export class SeenDeviceRequests {
  private readonly firstSeen = new Map<string, number>();

  /** Milliseconds left to answer the request; the count starts at the first call for it. */
  remaining(requestId: string): number {
    const now = Date.now();
    const seen = this.firstSeen.get(requestId) ?? now;
    this.firstSeen.set(requestId, seen);
    return Math.max(0, seen + DEVICE_AUTH_LIFE_MS - now);
  }
}
