/**
 * IPC for native chats: start a chat on a provider, send it the user's messages, close it. What the
 * chat does comes back as ChatEventEnvelopes on CHAT_EVENT_CHANNEL (published by the chat host).
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import type { ChatHost, ChatStartOptions } from '../services/chats/chat-host.js';
import { parseChatContext } from '../services/chats/chat-context.js';
import type { ChatProvider } from '../services/chats/chat-events.js';
import type { IpcRegistrar } from './sync-errors.js';

export interface ChatIpcDeps {
  host: Pick<ChatHost, 'start' | 'send' | 'close' | 'setModel'>;
}

const PROVIDERS: readonly ChatProvider[] = ['claude', 'codex'];

function field(raw: unknown, name: string): unknown {
  return raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>)[name] : undefined;
}

function chatIdOf(raw: unknown): string {
  const chatId = field(raw, 'chatId');
  if (typeof chatId !== 'string' || chatId === '') throw new Error('No chat was named.');
  return chatId;
}

function providerOf(raw: unknown): ChatProvider {
  const provider = field(raw, 'provider');
  if (!PROVIDERS.includes(provider as ChatProvider)) throw new Error('Unknown chat provider.');
  return provider as ChatProvider;
}

/** Longer than any model name a provider uses. */
const MODEL_NAME_LIMIT = 100;

function modelOf(raw: unknown): string {
  const model = field(raw, 'model');
  if (typeof model !== 'string' || model.trim() === '' || model.length > MODEL_NAME_LIMIT) throw new Error('No model was named.');
  return model;
}

function startOptionsOf(raw: unknown): ChatStartOptions {
  const options: ChatStartOptions = {};
  if (field(raw, 'model') !== undefined && field(raw, 'model') !== null) options.model = modelOf(raw);
  if (field(raw, 'context') !== undefined && field(raw, 'context') !== null) options.context = parseChatContext(field(raw, 'context'));
  return options;
}

function textOf(raw: unknown): string {
  const text = field(raw, 'text');
  if (typeof text !== 'string' || text.trim() === '') throw new Error('The message is empty.');
  return text;
}

export function registerChatHandlers(deps: ChatIpcDeps = { host: AppState.getInstance().chatHost }, ipc: IpcRegistrar = ipcMain): void {
  ipc.handle('chat_start', async (_e, raw) => {
    const provider = providerOf(raw);
    return { chatId: deps.host.start(provider, startOptionsOf(raw)) };
  });
  ipc.handle('chat_set_model', async (_e, raw) => {
    const chatId = chatIdOf(raw);
    await deps.host.setModel(chatId, modelOf(raw));
  });
  ipc.handle('chat_send', async (_e, raw) => {
    const chatId = chatIdOf(raw);
    await deps.host.send(chatId, textOf(raw));
  });
  ipc.handle('chat_close', async (_e, raw) => {
    deps.host.close(chatIdOf(raw));
  });
}
