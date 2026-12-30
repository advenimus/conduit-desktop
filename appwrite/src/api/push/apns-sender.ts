import http2 from 'node:http2';
import type { ProviderTokens } from './keys.ts';
import type { ApnsNotification } from './notification.ts';

export const APNS_ORIGIN = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' } as const;

/** `gone`: APNs no longer takes this device token, so it is dropped. */
export type Delivery = 'sent' | 'gone' | 'failed';

export interface PushSender {
  send(deviceToken: string, notification: ApnsNotification): Promise<Delivery>;
  /** Ends the connection once every send is done. */
  close(): void;
}

const REQUEST_TIMEOUT_MS = 10_000;
/** APNs answers 410 for a token no longer in use, and these reasons for one that never fits. */
const GONE_REASONS: ReadonlySet<string> = new Set(['BadDeviceToken', 'DeviceTokenNotForTopic']);
const TOKEN_REASONS: ReadonlySet<string> = new Set(['ExpiredProviderToken', 'InvalidProviderToken']);

function deliveryOf(status: number, reason: string, tokens: ProviderTokens): Delivery {
  if (status === 200) return 'sent';
  if (status === 410 || GONE_REASONS.has(reason)) return 'gone';
  if (TOKEN_REASONS.has(reason)) tokens.refused();
  console.warn('[push] APNs refused a notification', { status, reason });
  return 'failed';
}

/** APNs says why it refused in a JSON body: `{"reason":"…"}`. */
function reasonOf(text: string): string {
  try {
    const reason = (JSON.parse(text) as { reason?: unknown } | null)?.reason;
    return typeof reason === 'string' ? reason : '';
  } catch {
    return '';
  }
}

/** Sends notifications over one HTTP/2 connection to APNs, opened on the first send. Never throws. */
export function apnsSender(opts: { origin: string; topic: string; tokens: ProviderTokens; now: () => number }): PushSender {
  let session: http2.ClientHttp2Session | null = null;
  const connection = () => {
    if (session && !session.closed && !session.destroyed) return session;
    session = http2.connect(opts.origin);
    session.on('error', (e: NodeJS.ErrnoException) => console.warn('[push] could not reach APNs', { code: e.code ?? 'error' }));
    return session;
  };
  return {
    send(deviceToken, notification) {
      return new Promise<Delivery>((resolve) => {
        let settled = false;
        const settle = (d: Delivery) => {
          if (settled) return;
          settled = true;
          resolve(d);
        };
        try {
          const req = connection().request({
            ':method': 'POST',
            ':path': `/3/device/${deviceToken}`,
            authorization: `bearer ${opts.tokens.current(Math.floor(opts.now() / 1000))}`,
            'apns-topic': opts.topic,
            ...notification.headers,
          });
          req.setTimeout(REQUEST_TIMEOUT_MS, () => {
            req.close(http2.constants.NGHTTP2_CANCEL);
            settle('failed');
          });
          let status = 0;
          let text = '';
          req.on('response', (headers) => (status = Number(headers[':status'])));
          req.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
          req.on('end', () => settle(deliveryOf(status, reasonOf(text), opts.tokens)));
          req.on('error', (e: NodeJS.ErrnoException) => {
            console.warn('[push] a notification did not reach APNs', { code: e.code ?? 'error' });
            settle('failed');
          });
          req.end(JSON.stringify(notification.payload));
        } catch {
          settle('failed');
        }
      });
    },
    close() {
      session?.close();
      session = null;
    },
  };
}
