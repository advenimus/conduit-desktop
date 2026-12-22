/**
 * Messages from the main process that belong to one session. Electron copies a message once for each
 * listener, so the window listens once per channel and hands each message to its own session's view.
 */

import { listenSync, type UnlistenFn } from "./electron";

interface SessionMessage {
  readonly sessionId: string;
}

type Handler = (message: SessionMessage) => void;

interface Channel {
  readonly handlers: Map<string, Set<Handler>>;
  readonly stop: UnlistenFn;
}

const channels = new Map<string, Channel>();

function openChannel(name: string): Channel {
  const handlers = new Map<string, Set<Handler>>();
  const stop = listenSync<SessionMessage>(name, ({ payload }) => {
    for (const handler of [...(handlers.get(payload.sessionId) ?? [])]) handler(payload);
  });
  const channel = { handlers, stop };
  channels.set(name, channel);
  return channel;
}

/** Calls `handler` with each message of `sessionId` on the channel, until the returned function is called. */
export function onSessionEvent<T extends SessionMessage>(name: string, sessionId: string, handler: (message: T) => void): UnlistenFn {
  const { handlers, stop } = channels.get(name) ?? openChannel(name);
  const own = handlers.get(sessionId) ?? new Set<Handler>();
  handlers.set(sessionId, own);
  const added = (message: SessionMessage): void => handler(message as T);
  own.add(added);
  return () => {
    if (!own.delete(added)) return;
    if (own.size === 0) handlers.delete(sessionId);
    if (handlers.size > 0) return;
    stop();
    channels.delete(name);
  };
}
