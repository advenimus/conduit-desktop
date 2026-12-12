/**
 * MCP requests for memory (spec M4.4), answered for the agent of a Conduit chat from the vaults the
 * chat reaches. Every change adds a note with Undo to the chat. Anything but a Conduit chat is refused.
 */

import { randomUUID } from 'node:crypto';
import type { ChatEvent, ChatProvider } from '../../services/chats/chat-events.js';
import type { VaultReach } from '../../services/chats/vault-reach.js';
import { memoryRefusal } from '../../services/memory/memory-off.js';
import { appMemoryPorts, type MemoryVaultRegistry } from '../../services/memory/app-memory.js';
import { appMemoryUses } from '../../services/memory/app-memory-uses.js';
import { settingsMemoryHome, settingsUseMemory } from '../../services/memory/app-memory-home.js';
import { MEMORY_OFF_CODE, MEMORY_OFF_REFUSAL } from '../../services/memory/memory-switch.js';
import type { MemoryAbout } from '../../services/memory/memory-model.js';
import { tidyMemories, type TidyInput } from '../../services/memory/memory-tidy.js';
import { forgetMemories, listMemories, MemoryError, saveMemory, type MemoryChange } from '../../services/memory/memory-store.js';
import type { Caller, ChatRef } from '../../services/request-caller.js';
import { notifyRendererEntryChanged } from '../entry-helpers.js';
import { errorResponse, successResponse, type IpcResponse } from '../ipc-response.js';
import { vaultFailure } from '../vault-guard.js';

export const MEMORY_REQUEST_TYPES = new Set(['MemorySave', 'MemoryForget', 'MemoryList', 'MemoryTidy']);

const PROVIDER_NAMES: Record<ChatProvider, string> = { claude: 'Claude', codex: 'Codex' };

/**
 * A memory request needs a chat: its reach, its memory choice and a place for the note. Memory off for
 * the chat refuses it too, in this order: Conduit chat first, then memory on.
 */
export function memoryCallerRefusal(type: string, caller: Caller, chat: ChatRef | null, memoryOff: (chatId: string) => boolean = () => false): IpcResponse | null {
  if (!MEMORY_REQUEST_TYPES.has(type)) return null;
  const refusal = memoryRefusal({ conduitChat: caller === 'conduit' && chat !== null, memoryOff: chat !== null && memoryOff(chat.id) });
  return refusal ? errorResponse(refusal.code, refusal.message) : null;
}

export interface MemoryRequestState {
  readonly openVaults: MemoryVaultRegistry;
  readonly chatHost: { providerOf(chatId: string): ChatProvider; isMemoryOff(chatId: string): boolean; note(chatId: string, event: ChatEvent): void };
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((id): id is string => typeof id === 'string') : []);

function merges(v: unknown): NonNullable<TidyInput['merge']> {
  if (v === undefined) return [];
  const bad = () => new MemoryError('INVALID_ARGUMENT', 'merge is a list of { ids: [two or more memory ids], text: "the merged memory" }.');
  if (!Array.isArray(v)) throw bad();
  return v.map((item) => {
    const { ids: mergeIds, text } = (item ?? {}) as Record<string, unknown>;
    if (!Array.isArray(mergeIds) || mergeIds.some((id) => typeof id !== 'string') || typeof text !== 'string') throw bad();
    return { ids: mergeIds as string[], text };
  });
}

function aboutOf(v: unknown): MemoryAbout {
  if (v === 'you' || v === 'vault') return v;
  throw new MemoryError('INVALID_ARGUMENT', 'about must be "you" (about the user) or "vault" (about the vault it is saved in).');
}

function noted(state: MemoryRequestState, chat: ChatRef, change: MemoryChange): void {
  state.chatHost.note(chat.id, { type: 'memory_changed', id: randomUUID(), change });
  notifyRendererEntryChanged();
}

export function handleMemoryRequest(
  request: { type: string; payload?: Record<string, unknown> },
  state: MemoryRequestState,
  chat: ChatRef,
  reach: VaultReach | null,
): IpcResponse {
  if (!settingsUseMemory()) return errorResponse(MEMORY_OFF_CODE, MEMORY_OFF_REFUSAL);
  const p = request.payload ?? {};
  const ports = appMemoryPorts(state.openVaults, reach, settingsMemoryHome, appMemoryUses());
  try {
    switch (request.type) {
      case 'MemorySave': {
        const editor = { kind: 'agent' as const, name: PROVIDER_NAMES[state.chatHost.providerOf(chat.id)] };
        const { change, ...saved } = saveMemory(ports, { text: str(p.text) ?? '', about: aboutOf(p.about), vault: str(p.vault), replaces: ids(p.replaces) }, editor);
        if (change) noted(state, chat, change);
        return successResponse(saved);
      }
      case 'MemoryForget': {
        const changes = forgetMemories(ports, { ids: ids(p.ids) });
        for (const change of changes) noted(state, chat, change);
        return successResponse({ forgotten: changes.map((c) => ({ id: c.memory_id, vault: c.vault })) });
      }
      case 'MemoryTidy': {
        const editor = { kind: 'agent' as const, name: PROVIDER_NAMES[state.chatHost.providerOf(chat.id)] };
        const change = tidyMemories(ports, { merge: merges(p.merge), forget: ids(p.forget) }, editor);
        noted(state, chat, change);
        return successResponse({
          merged: change.merged.map((m) => ({ id: m.memory_id, vault: m.vault, absorbed: m.absorbed.map((a) => a.memory_id) })),
          dropped: change.dropped.map((d) => ({ id: d.memory_id, vault: d.vault })),
        });
      }
      case 'MemoryList':
        return successResponse(listMemories(ports, { query: str(p.query) }));
      default:
        return errorResponse('UNKNOWN_REQUEST', `Unknown memory request ${request.type}`);
    }
  } catch (e) {
    if (e instanceof MemoryError) return errorResponse(e.code, e.message);
    return vaultFailure('MEMORY_ERROR', e);
  }
}
