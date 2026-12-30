import type { KeptWaiting } from './chat-queue-file.js';

/**
 * Words the user sent, with the copy of them that may be kept. The copy is made as they arrive, before
 * anything is waited for: a vault that locks meanwhile could no longer hide its secrets in them. What
 * takes words on their way to a chat takes these, so none can come without their copy.
 */
export class TypedWords {
  readonly kept: Pick<KeptWaiting, 'text' | 'masked'>;

  constructor(readonly text: string, keep: (text: string) => Pick<KeptWaiting, 'text' | 'masked'>) {
    this.kept = keep(text);
  }
}
