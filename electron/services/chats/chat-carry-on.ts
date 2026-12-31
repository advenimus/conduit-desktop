// What a paused chat's agent is told with the first message after it opened again: what was waiting
// for an answer is asked again, then the agent hears that Conduit restarted or a vault was locked,
// with the user's own words when there are any.

import type { ChatEvent, ChatProvider } from './chat-events.js';
import type { PausedChat, PausedQuestion } from './chat-pause.js';
import type { ProviderChat } from './provider-chat.js';
import { CONTINUED, RESTART_LABEL, restartNote } from './restart-note.js';
import type { AskedAgain } from './restart-question.js';
import type { ToldAhead } from './told-ahead.js';
import { VAULT_PAUSE_LABEL, vaultPauseNote } from './vault-pause-note.js';
import type { ChatRef } from '../request-caller.js';

const CANNOT_ASK_AGAIN = 'Conduit could not ask the user about it again.';

export interface CarryOnOptions {
  /**
   * Asks again, in the approval queue, a question that was waiting when Conduit closed; null when the
   * chat closed or was stopped before the answer. Absent: such a question cannot be asked again here.
   */
  askAgain?(chat: ChatRef, provider: ChatProvider, question: PausedQuestion, emit: (event: ChatEvent) => void, stopped: AbortSignal): Promise<AskedAgain | null>;
  /** Whether a vault is open now (by its open-vault id), told to a chat a vault lock paused as it continues. */
  isVaultOpen?(vaultId: string): boolean;
}

/** What a chat was at when it was paused, until its agent was told, with what was asked again so far. */
export interface Unfinished {
  readonly paused: PausedChat;
  readonly asked: AskedAgain[];
}

export class ChatCarryOn {
  constructor(
    private readonly options: CarryOnOptions,
    private readonly ahead: Pick<ToldAhead, 'showAs'>,
    private readonly chatOf: (chatId: string) => { ref: ChatRef; provider: ChatProvider; emit: (event: ChatEvent) => void },
  ) {}

  /** Asks again what is still to be asked. False when it was given up before an answer. */
  async ask(chatId: string, { paused, asked }: Unfinished, stopped: AbortSignal): Promise<boolean> {
    const { ref, provider, emit } = this.chatOf(chatId);
    for (const question of paused.questions.slice(asked.length)) {
      const again = this.options.askAgain
        ? await this.options.askAgain(ref, provider, question, emit, stopped)
        : { question, result: 'cannot' as const, message: CANNOT_ASK_AGAIN };
      if (again === null || stopped.aborted) return false;
      asked.push(again);
    }
    return true;
  }

  /** Tells the agent, with `ownWords`, which the chat shows in place of what it was told. */
  async tell(chatId: string, chat: ProviderChat, { paused, asked }: Unfinished, ownWords: string | null, stopped: AbortSignal): Promise<void> {
    const { lock, sessions } = paused;
    const asSent = lock ? vaultPauseNote(lock, sessions, this.options.isVaultOpen?.(lock.vault.id) ?? false, ownWords) : restartNote(asked, ownWords);
    const text = ownWords ?? CONTINUED;
    const shown = this.ahead.showAs(chatId, { asSent, text, context: lock ? VAULT_PAUSE_LABEL : RESTART_LABEL });
    try {
      await chat.send(asSent, text, stopped);
    } finally {
      shown();
    }
  }
}
