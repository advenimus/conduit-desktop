// A Claude chat's own empty working folder; Claude Code keys the chat's session files on it.

import fs from 'node:fs';
import path from 'node:path';
import { isChatId } from './chat-record.js';

export function chatWorkFolder(dataDir: string, chatId: string): string {
  return path.join(dataDir, 'chats', 'work', chatId);
}

/** Removes a deleted chat's working folder; any other name is left alone. */
export function removeChatWorkFolder(dataDir: string, chatId: string): void {
  if (!isChatId(chatId)) return;
  fs.rmSync(chatWorkFolder(dataDir, chatId), { recursive: true, force: true });
}
