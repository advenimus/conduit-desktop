// A paused chat, once it is open again: what was waiting for an answer is asked again, then the agent
// is told that Conduit restarted or a vault was locked, with the user's own words when there are any.

import type { ChatEvent, ChatProvider } from './chat-events.js';
import type { ChatOutbox } from './chat-outbox.js';
import type { PausedChat, PausedQuestion } from './chat-pause.js';
import type { Batch } from './chat-queue.js';
import { CONTINUED, RESTART_LABEL, restartNote } from './restart-note.js';
import type { AskedAgain } from './restart-question.js';
import type { ToldAhead } from './told-ahead.js';
import { VAULT_PAUSE_LABEL, vaultPauseNote } from './vault-pause-note.js';
import type { ChatRef } from '../request-caller.js';

const CANNOT_ASK_AGAIN = 'Conduit could not ask the user about it again.';
export const STOPPED_NOTE = 'Stopped';

export interface CarryOnOptions {
  /**
   * Asks again, in the approval queue, a question that was waiting when Conduit closed; null when the
   * chat closed before the answer. Absent: such a question cannot be asked again here.
   */
  askAgain?(chat: ChatRef, provider: ChatProvider, question: PausedQuestion, emit: (event: ChatEvent) => void, stopped: AbortSignal): Promise<AskedAgain | null>;
  /** Whether a vault is open now (by its open-vault id), told to a chat a vault lock paused as it continues. */
  isVaultOpen?(vaultId: string): boolean;
}

export class ChatCarryOn {
  private readonly running = new Map<string, AbortController>();

  constructor(
    private readonly options: CarryOnOptions,
    private readonly outbox: Pick<ChatOutbox, 'hold' | 'takeNext' | 'advance' | 'go'>,
    private readonly ahead: Pick<ToldAhead, 'showAs'>,
  ) {}

  /** The chat asks again what was waiting, or tells the agent. */
  has(chatId: string): boolean {
    return this.running.has(chatId);
  }

  /** `batch` goes with what the agent is told. A failure is noted in the chat and holds what waits. */
  async run(chat: ChatRef, provider: ChatProvider, paused: PausedChat, batch: Batch | null, emit: (event: ChatEvent) => void): Promise<void> {
    const chatId = chat.id;
    const stop = new AbortController();
    this.running.set(chatId, stop);
    // Continue has answered by the time these go.
    batch?.keep();
    try {
      const asked: AskedAgain[] = [];
      for (const question of paused.questions) {
        const again = this.options.askAgain
          ? await this.options.askAgain(chat, provider, question, emit, stop.signal)
          : { question, result: 'cannot' as const, message: CANNOT_ASK_AGAIN };
        if (stop.signal.aborted) return;
        if (again === null) {
          this.outbox.hold(chatId);
          return;
        }
        asked.push(again);
      }
      this.running.delete(chatId);
      if (batch && !this.outbox.takeNext(chatId, batch)) {
        emit({ type: 'notice', text: STOPPED_NOTE });
        this.outbox.advance(chatId);
        return;
      }
      const ownWords = batch?.text ?? null;
      const lock = paused.lock;
      const asSent = lock
        ? vaultPauseNote(lock, paused.sessions, this.options.isVaultOpen?.(lock.vault.id) ?? false, ownWords)
        : restartNote(asked, ownWords);
      const text = ownWords ?? CONTINUED;
      this.ahead.showAs(chatId, { asSent, text, context: lock ? VAULT_PAUSE_LABEL : RESTART_LABEL });
      await this.outbox.go(chatId, asSent, batch, (provided, stopped) => provided.send(asSent, text, stopped));
    } catch (err) {
      if (stop.signal.aborted) return;
      this.outbox.hold(chatId);
      emit({ type: 'notice', text: err instanceof Error ? err.message : String(err) });
    } finally {
      if (this.running.get(chatId) === stop) this.running.delete(chatId);
      this.ahead.showAs(chatId, null);
    }
  }

  /** The chat closes: what is asked again is taken down, and the agent is told nothing. */
  stop(chatId: string): void {
    this.running.get(chatId)?.abort();
  }

  forget(chatId: string): void {
    this.running.delete(chatId);
  }
}
