/**
 * MCP requests for memory (spec M4.4), answered for the agent of a Conduit chat from the vaults the
 * chat reaches. Every change adds a note with Undo to the chat. Anything but a Conduit chat is refused.
 */

import { randomUUID } from 'node:crypto';
import { notedApprovals } from '../../services/action-log/action-context.js';
import { recordedApproval } from '../../services/action-log/action-record.js';
import { logAudit } from '../../services/audit.js';
import type { AppState } from '../../services/state.js';
import type { ChatEvent, ChatProvider } from '../../services/chats/chat-events.js';
import type { VaultReach } from '../../services/chats/vault-reach.js';
import { memoryRefusal } from '../../services/memory/memory-off.js';
import { appMemoryPorts, type MemoryVaultRegistry } from '../../services/memory/app-memory.js';
import { appTeamMemory } from '../../ipc/team-memory-reader.js';
import { appMemoryUses } from '../../services/memory/app-memory-uses.js';
import { settingsMemoryHome, settingsUseMemory } from '../../services/memory/app-memory-home.js';
import { MEMORY_OFF_CODE, MEMORY_OFF_REFUSAL } from '../../services/memory/memory-switch.js';
import { appHomeOffers, type OfferChatHost } from '../../services/memory/app-home-offers.js';
import { noHomeRefusal, type WaitingSave } from '../../services/memory/memory-home-offer.js';
import { NO_MEMORY_HOME_CODE } from '../../services/memory/memory-reach.js';
import { chatReaches } from '../../services/chats/chat-reach.js';
import { readSettings, writeSettings } from '../../ipc/settings.js';
import type { MemoryOfferDeps } from '../../ipc/memory-offer.js';
import { memoryAuditEvents } from '../../services/memory/memory-audit.js';
import type { MemoryAbout, MemoryEditor } from '../../services/memory/memory-model.js';
import { tidyMemories, type TidyInput } from '../../services/memory/memory-tidy.js';
import { forgetMemories, listMemories, MemoryError, saveMemory, type MemoryChange, type MemoryPorts, type SaveInput, type SavedMemory } from '../../services/memory/memory-store.js';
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

export interface MemoryRequestState extends Pick<AppState, 'teamService' | 'teamVaultManager'> {
  readonly openVaults: MemoryVaultRegistry;
  readonly chatHost: OfferChatHost & { providerOf(chatId: string): ChatProvider; isMemoryOff(chatId: string): boolean };
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
function ids(v: unknown, name: string): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.some((id) => typeof id !== 'string')) throw new MemoryError('INVALID_ARGUMENT', `${name} is a list of memory ids.`);
  return v as string[];
}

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

function noted(state: MemoryRequestState, chatId: string, change: MemoryChange, agent: string): void {
  state.chatHost.note(chatId, { type: 'memory_changed', id: randomUUID(), change });
  notifyRendererEntryChanged();
  const teamVaults = new Set(state.openVaults.list().filter((v) => v.kind === 'team').map((v) => v.id));
  for (const event of memoryAuditEvents(change, { name: agent, approval: recordedApproval(notedApprovals(), 'ran') })) {
    if (event.teamVaultId !== undefined && teamVaults.has(event.teamVaultId)) logAudit(state, event);
  }
}

/** A save that finds no memory home is held behind the card offering a personal vault, and refused meanwhile (spec M4.9). */
function saveOrOffer(state: MemoryRequestState, chat: ChatRef, ports: MemoryPorts, input: SaveInput, editor: MemoryEditor): SavedMemory {
  try {
    return saveMemory(ports, input, editor);
  } catch (e) {
    if (!(e instanceof MemoryError) || e.code !== NO_MEMORY_HOME_CODE) throw e;
    throw noHomeRefusal(appHomeOffers(state.chatHost).refused(chat.id, { input, editor }));
  }
}

const appPorts = (state: MemoryRequestState, reach: VaultReach | null) => appMemoryPorts(state.openVaults, reach, settingsMemoryHome, appMemoryUses(), appTeamMemory());

/** What the card offering a personal vault does in the app: lands held saves in the chat's own reach under the rules as they are now, and tells the chat of one that fails. */
export function appMemoryOfferDeps(state: MemoryRequestState): MemoryOfferDeps {
  return {
    offers: appHomeOffers(state.chatHost),
    openVaults: state.openVaults,
    chosenHome: { set: (home) => writeSettings({ ...readSettings(), memory_home: home }) },
    land: (chatId, save: WaitingSave) => {
      if (!settingsUseMemory() || state.chatHost.isMemoryOff(chatId)) throw new MemoryError(MEMORY_OFF_CODE, MEMORY_OFF_REFUSAL);
      const reach = chatReaches.of(chatId);
      if (reach === null) throw new MemoryError('CHAT_CLOSED', 'The chat is closed, so it has no vaults to save in.');
      const agent = PROVIDER_NAMES[state.chatHost.providerOf(chatId)];
      const { change } = saveMemory(appPorts(state, reach), save.input, save.editor);
      if (change) noted(state, chatId, change, agent);
    },
    failed: (chatId, _save, error) => {
      const why = error instanceof Error ? error.message : 'Conduit could not save it.';
      state.chatHost.note(chatId, { type: 'notice', text: `A memory the agent tried to keep was not saved: ${why}` });
    },
  };
}

export function handleMemoryRequest(
  request: { type: string; payload?: Record<string, unknown> },
  state: MemoryRequestState,
  chat: ChatRef,
  reach: VaultReach | null,
): IpcResponse {
  if (!settingsUseMemory()) return errorResponse(MEMORY_OFF_CODE, MEMORY_OFF_REFUSAL);
  const p = request.payload ?? {};
  const ports = appPorts(state, reach);
  const agent = PROVIDER_NAMES[state.chatHost.providerOf(chat.id)];
  const editor = { kind: 'agent' as const, name: agent };
  try {
    switch (request.type) {
      case 'MemorySave': {
        const input = { text: str(p.text) ?? '', about: aboutOf(p.about), vault: str(p.vault), replaces: ids(p.replaces, 'replaces') };
        const { change, ...saved } = saveOrOffer(state, chat, ports, input, editor);
        if (change) noted(state, chat.id, change, agent);
        return successResponse(saved);
      }
      case 'MemoryForget': {
        const changes = forgetMemories(ports, { ids: ids(p.ids, 'ids') }, editor);
        for (const change of changes) noted(state, chat.id, change, agent);
        return successResponse({ forgotten: changes.map((c) => ({ id: c.memory_id, vault: c.vault })) });
      }
      case 'MemoryTidy': {
        const change = tidyMemories(ports, { merge: merges(p.merge), forget: ids(p.forget, 'forget') }, editor);
        noted(state, chat.id, change, agent);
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
