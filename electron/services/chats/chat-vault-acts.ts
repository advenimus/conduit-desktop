// The vaults each chat open here has acted in, by chat id: the main process notes the vault of every
// request a chat's token sends that reached one vault, and forgets a chat once it closes here.

import type { SessionVault } from '../session-record.js';
import { sameVault } from '../vault-lock-scope.js';

export class ChatVaultActs {
  private readonly byChat = new Map<string, SessionVault[]>();

  note(chatId: string | null | undefined, vault: SessionVault | null): void {
    if (!chatId || vault === null) return;
    const acted = this.byChat.get(chatId) ?? [];
    if (!acted.some((v) => sameVault(v, vault))) this.byChat.set(chatId, [...acted, { kind: vault.kind, vaultId: vault.vaultId }]);
  }

  of(chatId: string): readonly SessionVault[] {
    return this.byChat.get(chatId) ?? [];
  }

  end(chatId: string): void {
    this.byChat.delete(chatId);
  }
}

export const chatVaultActs = new ChatVaultActs();
