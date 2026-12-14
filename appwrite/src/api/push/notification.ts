import { createHash } from 'node:crypto';

/** The only words a push ever shows. None names the host, the chat or the work. */
export const PUSH_TEXTS = { needs: 'Your agent needs you', replied: 'Your agent replied', done: 'Your agent is done' } as const;

/** Press and hold on these opens the phone's look at the question. */
export const AGENT_CATEGORY = 'conduit.agent';
const KEEP_SECONDS = 24 * 60 * 60;

/** `badge`: how many questions wait on the user at the host that asked; the app icon shows it as sent. */
export type PushEvent = (
  | { kind: 'needs' | 'answered'; hostId: string; requestId: string }
  | { kind: 'replied' | 'done'; hostId: string; chatId: string }
) & { badge?: number };

export type PushKind = PushEvent['kind'];

export interface ApnsNotification {
  headers: Record<string, string>;
  payload: { aps: { alert: { body: string } } & Record<string, unknown>; conduit: Record<string, unknown> };
}

/** One notification per question, and one per chat for its replies: a later push takes an earlier one's place. */
function collapseId(event: PushEvent): string {
  const subject = 'requestId' in event ? `q:${event.requestId}` : `c:${event.chatId}`;
  return createHash('sha256').update(`${event.hostId}\u0000${subject}`).digest('base64url');
}

/**
 * The APNs request for one event. A waiting question asks for the phone at once and can be pressed
 * and held; once answered, the same notification is taken over quietly (its service extension clears
 * it where the phone allows). Only ids travel: the phone asks its host for the rest.
 */
export function apnsNotification(event: PushEvent, nowSeconds: number): ApnsNotification {
  const answered = event.kind === 'answered';
  const text = event.kind === 'replied' || event.kind === 'done' ? PUSH_TEXTS[event.kind] : PUSH_TEXTS.needs;
  const aps: ApnsNotification['payload']['aps'] = { alert: { body: text } };
  if (!answered) aps.sound = 'default';
  aps['mutable-content'] = 1;
  if ('requestId' in event) aps.category = AGENT_CATEGORY;
  aps['thread-id'] = AGENT_CATEGORY;
  if (answered) aps['interruption-level'] = 'passive';
  if (event.badge !== undefined) aps.badge = event.badge;
  const conduit = 'requestId' in event ? { v: 1, k: event.kind, h: event.hostId, r: event.requestId } : { v: 1, k: event.kind, h: event.hostId, c: event.chatId };
  return {
    headers: {
      'apns-push-type': 'alert',
      'apns-priority': answered ? '5' : '10',
      'apns-expiration': String(nowSeconds + KEEP_SECONDS),
      'apns-collapse-id': collapseId(event),
    },
    payload: { aps, conduit },
  };
}
