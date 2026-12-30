/**
 * The Stops the user pressed in each chat, Send now included. A tool call of the reply that is being
 * stopped may be past every question by then, so the main process asks here before it acts.
 */

interface Stops {
  /** Counts every press, so a call from before one is known for good. */
  presses: number;
  /** The presses whose stop has not settled. */
  underWay: number;
  /** Whether the reply is still being stopped once the stop settled. */
  stopping: () => boolean;
}

export class ReplyStops {
  private readonly chats = new Map<string, Stops>();

  /** Runs `stop`, which stops the chat's reply. `stopping` says, until that reply ended, that it is being stopped. */
  async during<T>(chatId: string, stopping: () => boolean, stop: () => Promise<T>): Promise<T> {
    const stops = this.chats.get(chatId) ?? { presses: 0, underWay: 0, stopping };
    this.chats.set(chatId, stops);
    stops.presses += 1;
    stops.underWay += 1;
    stops.stopping = stopping;
    try {
      return await stop();
    } finally {
      stops.underWay -= 1;
    }
  }

  /** For a call that comes in now: whether the reply it belongs to was stopped, asked at any time later. */
  watch(chatId: string): () => boolean {
    const before = this.chats.get(chatId)?.presses ?? 0;
    return () => {
      const stops = this.chats.get(chatId);
      return stops !== undefined && (stops.presses !== before || stops.underWay > 0 || stops.stopping());
    };
  }
}

export const replyStops = new ReplyStops();
