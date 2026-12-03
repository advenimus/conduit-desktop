/**
 * IPC for native chats: start a chat on a provider, send it the user's messages, close it, and open
 * the signed-in account's newest saved chat. What the chat does comes back as ChatEventEnvelopes on
 * CHAT_EVENT_CHANNEL (published by the chat host).
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import type { ChatHost, ChatStartOptions } from '../services/chats/chat-host.js';
import { parseChatContext } from '../services/chats/chat-context.js';
import type { ChatEvent, ChatProvider } from '../services/chats/chat-events.js';
import type { SavedChats, SavedChatsStatus } from '../services/chats/saved-chats.js';
import { appSavedChats } from '../services/chats/app-saved-chats.js';
import type { IpcRegistrar } from './sync-errors.js';

export interface ChatIpcDeps {
  host: Pick<ChatHost, 'start' | 'send' | 'close' | 'setModel' | 'isOpen'>;
  saved: Pick<SavedChats, 'status' | 'list' | 'read' | 'startOver' | 'screenshotCount' | 'deleteScreenshots'>;
  /** The signed-in account; null in local mode. */
  viewerId(): string | null;
}

export interface LatestSavedChat {
  status: SavedChatsStatus;
  /** Saved chats nobody can be shown, because their header is damaged. */
  damaged: number;
  chat: {
    chatId: string;
    provider: ChatProvider;
    events: readonly ChatEvent[];
    skipped: number;
    /** Still running in this app; false for a chat saved before a restart or closed since. */
    live: boolean;
  } | null;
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

async function latestSavedChat(deps: ChatIpcDeps): Promise<LatestSavedChat> {
  const viewer = deps.viewerId();
  const { chats, damaged } = await deps.saved.list(viewer);
  const newest = chats[0] ? await deps.saved.read(chats[0].header.chatId, viewer) : null;
  const chat = newest && {
    chatId: newest.header.chatId,
    provider: newest.header.provider,
    events: newest.events,
    skipped: newest.skipped,
    live: deps.host.isOpen(newest.header.chatId),
  };
  return { status: await deps.saved.status(), damaged, chat };
}

function appDeps(): ChatIpcDeps {
  const state = AppState.getInstance();
  return { host: state.chatHost, saved: appSavedChats(), viewerId: () => state.authService.getAuthState().user?.id ?? null };
}

export function registerChatHandlers(deps: ChatIpcDeps = appDeps(), ipc: IpcRegistrar = ipcMain): void {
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
  ipc.handle('chat_saved_latest', async () => latestSavedChat(deps));
  ipc.handle('chat_saved_start_over', async () => {
    await deps.saved.startOver();
  });
  ipc.handle('chat_screenshots_count', async () => ({ count: await deps.saved.screenshotCount(deps.viewerId()) }));
  ipc.handle('chat_screenshots_delete', async () => ({ deleted: await deps.saved.deleteScreenshots(deps.viewerId()) }));
}
