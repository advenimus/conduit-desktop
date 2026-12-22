/**
 * Risky commands for one session take turns: one is asked about, answered and sent, and only then
 * the next is checked and asked about. Asked about together, each one sent would end the answers to
 * the others. Harmless input and other sessions never wait here.
 */

/** How long a turn waits for the call the user allowed: the agent's program may hold it back until the next one is allowed too. */
export const CALL_WAIT_MS = 5_000;

export interface TurnTaker {
  /** The chat whose tool call takes the turn, before that call's request comes in on the socket. */
  readonly chatId?: string;
  /** Fires when the asker stops waiting: it leaves its place, and `take` gives way at once. */
  readonly stopped?: AbortSignal;
  /** Called when the turn is not free yet. */
  readonly waits?: () => void;
}

export interface Turn {
  /** May be called more than once. */
  end(): void;
  /** The user allowed the chat's tool call: the turn ends by itself when the call does not come in soon. */
  awaitCall(): void;
}

interface Place {
  readonly chatId: string | null;
  readonly start: () => void;
  readonly leave: () => void;
  /** Runs while the allowed call has not come in. */
  callDue: ReturnType<typeof setTimeout> | null;
}

export class RiskyTurns {
  /** By `sessionKey`; the first in a line has the turn. */
  private readonly lines = new WeakMap<object, Place[]>();

  /** Waits for the session's turn. */
  async take(session: object, { chatId, stopped, waits }: TurnTaker = {}): Promise<Turn> {
    const line = this.lines.get(session) ?? [];
    this.lines.set(session, line);
    let start = (): void => {};
    const started = new Promise<void>((resolve) => { start = resolve; });
    const leave = (): void => {
      clearTimeout(place.callDue ?? undefined);
      const at = line.indexOf(place);
      if (at === -1) return;
      line.splice(at, 1);
      if (at === 0) line[0]?.start();
    };
    const place: Place = { chatId: chatId ?? null, start, leave, callDue: null };
    line.push(place);
    const turn: Turn = { end: leave, awaitCall: () => { place.callDue = setTimeout(leave, CALL_WAIT_MS); } };
    if (line[0] === place || stopped?.aborted) return turn;
    waits?.();
    const stop = (): void => {
      leave();
      place.start();
    };
    stopped?.addEventListener('abort', stop, { once: true });
    await started;
    stopped?.removeEventListener('abort', stop);
    return turn;
  }

  /**
   * A chat's request came in on the socket. When a tool call of the chat has the session's turn, the
   * request must not wait for it, and gets what to call once it is answered; otherwise null. A turn
   * that waited for its call then ends with that answer, also when the chat never hears of it.
   */
  callCameIn(session: object, chatId: string | undefined): (() => void) | null {
    const place = this.lines.get(session)?.[0];
    if (!place || chatId === undefined || place.chatId !== chatId) return null;
    if (place.callDue === null) return () => {};
    clearTimeout(place.callDue);
    place.callDue = null;
    return place.leave;
  }
}

export const riskyTurns = new RiskyTurns();
