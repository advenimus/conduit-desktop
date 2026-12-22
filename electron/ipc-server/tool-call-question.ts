/**
 * What a chat's question about one MCP tool call says, built before the MCP server sends anything:
 * the call is read as the request its tool sends, so the question names the same vault and asset
 * that request reaches, and the pass the answer opens covers it.
 */

import type { DescribedCall } from '../services/chats/chat-tool-approval.js';
import { actingSessionId } from './agent-requests.js';
import { toolCallClass } from '../services/ai/tool-classes.js';
import { handlerAsksItself, requestRisk, savedCommandOf, toolRequest } from './request-classes.js';
import { describeRequest, requestTargetId } from './request-detail.js';
import { previewScheduledRequest, scheduledDeps, withSchedule, type ScheduledRequestDeps } from './handlers/scheduled.js';
import { requestAsset } from './request-asset.js';
import { entryNameIn, type RequestVaultState } from './request-vault.js';
import { chooseVaultInReach } from './chat-vault-reach.js';
import type { ChatRef } from '../services/request-caller.js';
import { anotherChatRefusal } from './chat-sessions.js';
import type { VaultReach } from '../services/chats/vault-reach.js';
import { takenOverRefusal, type TakenOverLookup } from './taken-over.js';
import { sessionOf, typedLines, type TypedLinesState } from './typed-lines.js';
import { parseKeySequences } from '../services/chats/key-sequences.js';

type Payload = Record<string, unknown>;

/** Tools whose action goes out as a request listed under another tool. */
const SENDS: Readonly<Record<string, string>> = Object.freeze({ entry_edit_notes: 'EntryUpdateNotes' });

/** The request the MCP server sends for the call, with the payload fields it renames. */
export function requestOfCall(tool: string, input: Payload): { type: string; payload: Payload } {
  // Tools name a session `connection_id`; most socket requests name it `session_id`.
  const named = typeof input.connection_id === 'string' && input.session_id === undefined ? { ...input, session_id: input.connection_id } : input;
  if (tool === 'terminal_send_keys') {
    const waits = typeof input.wait_ms === 'number' && input.wait_ms > 0;
    const keys = typeof input.keys === 'string' ? input.keys : '';
    return { type: waits ? 'TerminalSendKeys' : 'TerminalWrite', payload: { ...named, data: [...parseKeySequences(keys)] } };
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

/** What a chat's question reads: the open vaults and sessions, which sessions the user took over, and the scheduled chats. */
export type ToolCallState = RequestVaultState & TakenOverLookup & Pick<TypedLinesState, 'terminalManager'> & { readonly scheduledChats?: ScheduledRequestDeps['scheduler'] };

/** `reach`: the vaults the asking chat can reach; null: every open vault. `chat`: the asking chat; null when none is named. */
export function describeToolCall(tool: string, input: Payload, state: ToolCallState, reach: VaultReach | null = null, chat: Pick<ChatRef, 'id'> | null = null): DescribedCall {
  const request = requestOfCall(tool, input);
  // The main process would refuse it, so the user is never asked about it.
  const notTheirs = (chat && anotherChatRefusal(request, chat, state.mcpConnections)) ?? takenOverRefusal(request, state);
  if (notTheirs) return { kind: 'refused', message: notTheirs.payload.message };
  const resolution = chooseVaultInReach(request, state, reach);
  if (resolution.kind === 'refused') return { kind: 'refused', message: String((resolution.response.payload as { message?: unknown }).message) };
  const reached = resolution.vault;
  const savedCommand = savedCommandOf(request, reached.unlocked());
  const typedBefore = typedLines.before(request, state);
  const risk = requestRisk(request, savedCommand, typedBefore);
  const toolClass = toolCallClass(tool, input, { risky: risk !== null });
  const schedule = previewScheduledRequest(request, scheduledDeps(state, reach));
  if ('refused' in schedule) return { kind: 'refused', message: String((schedule.refused.payload as { message?: unknown }).message) };
  const detail = describeRequest(request, toolClass, {
    sessionName: (id) => state.mcpConnections.get(id)?.name ?? null,
    entryName: (id) => entryNameIn(reached, id),
    savedCommand,
    typedBefore,
    keys: tool === 'terminal_send_keys' && typeof input.keys === 'string' ? input.keys : null,
  });
  return {
    kind: 'ask',
    toolClass,
    vault: reached.question(),
    targetId: requestTargetId(request.type, request.payload),
    assetId: requestAsset(request.type, request.payload, state.mcpConnections),
    riskyText: risk?.text ?? null,
    inputs: typedLines.inputs(request, state),
    session: sessionOf(request, state) ?? null,
    actsIn: actingSessionId(request.type, request.payload),
    detail: withSchedule({ ...detail, tool }, schedule.ok),
  };
}
