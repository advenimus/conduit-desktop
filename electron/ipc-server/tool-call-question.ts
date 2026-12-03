/**
 * What a chat's question about one MCP tool call says, built before the MCP server sends anything:
 * the call is read as the request its tool sends, so the question names the same vault and asset
 * that request reaches, and the pass the answer opens covers it.
 */

import type { DescribedCall } from '../services/chats/chat-tool-approval.js';
import { toolCallClass } from '../services/ai/tool-classes.js';
import { handlerAsksItself, toolRequest } from './request-classes.js';
import { describeRequest, requestTarget } from './request-detail.js';
import { requestAsset } from './request-asset.js';
import type { RequestVault, RequestVaultState } from './request-vault.js';
import { chooseVaultInReach } from './chat-vault-reach.js';
import type { VaultReach } from '../services/chats/vault-reach.js';
import { takenOverRefusal, type TakenOverLookup } from './taken-over.js';

type Payload = Record<string, unknown>;

/** Tools whose action goes out as a request listed under another tool. */
const SENDS: Readonly<Record<string, string>> = Object.freeze({ entry_edit_notes: 'EntryUpdateNotes' });

const utf8 = new TextEncoder();

/** The request the MCP server sends for the call, with the payload fields it renames. */
export function requestOfCall(tool: string, input: Payload): { type: string; payload: Payload } {
  // Tools name a session `connection_id`; most socket requests name it `session_id`.
  const named = typeof input.connection_id === 'string' && input.session_id === undefined ? { ...input, session_id: input.connection_id } : input;
  if (tool === 'terminal_send_keys') {
    const waits = typeof input.wait_ms === 'number' && input.wait_ms > 0;
    const keys = typeof input.keys === 'string' ? input.keys : '';
    return { type: waits ? 'TerminalSendKeys' : 'TerminalWrite', payload: { ...named, data: [...utf8.encode(keys)] } };
  }
  if (tool === 'connection_close') return { type: 'ConnectionClose', payload: { ...named, id: input.connection_id } };
  if (tool === 'secret_reveal') return { type: 'CredentialGet', payload: { ...named, reveal: true } };
  const type = Object.hasOwn(SENDS, tool) ? SENDS[tool] : (toolRequest(tool) ?? tool);
  return { type, payload: named };
}

/** The call's handler asks the user itself before it acts (revealing a secret). */
export function callAsksItself(tool: string, input: Payload): boolean {
  return handlerAsksItself(requestOfCall(tool, input));
}

function entryName(reached: RequestVault<unknown>, entryId: string): string | null {
  try {
    const vault = reached.unlocked() as { getEntryMeta(id: string): { name?: string } } | null;
    return vault?.getEntryMeta(entryId).name || null;
  } catch {
    return null;
  }
}

/** What a chat's question reads: the open vaults and sessions, and which sessions the user took over. */
export type ToolCallState = RequestVaultState & TakenOverLookup;

/** `reach`: the vaults the asking chat can reach; null: every open vault. */
export function describeToolCall(tool: string, input: Payload, state: ToolCallState, reach: VaultReach | null = null): DescribedCall {
  const toolClass = toolCallClass(tool, input);
  const request = requestOfCall(tool, input);
  // The main process would refuse it, so the user is never asked about it.
  const takenOver = takenOverRefusal(request, state);
  if (takenOver) return { kind: 'refused', message: takenOver.payload.message };
  const resolution = chooseVaultInReach(request, state, reach);
  if (resolution.kind === 'refused') return { kind: 'refused', message: String((resolution.response.payload as { message?: unknown }).message) };
  const reached = resolution.vault;
  const detail = describeRequest(request, toolClass, {
    sessionName: (id) => state.mcpConnections.get(id)?.name ?? null,
    entryName: (id) => entryName(reached, id),
  });
  return {
    kind: 'ask',
    toolClass,
    vault: reached.question(),
    targetId: requestTarget(request.type, request.payload)?.id ?? null,
    assetId: requestAsset(request.type, request.payload, state.mcpConnections),
    detail: { ...detail, tool },
  };
}
