// What a Codex chat shows for each notification Codex sends about its thread, in the chat events
// shared by Claude and Codex chats.

import { signedOutChatMessage } from '../providers/provider-help.js';
import type { ChatEvent } from '../../chats/chat-events.js';
import { withImages } from '../../chats/chat-images.js';

type Params = Record<string, unknown>;

const record = (v: unknown): Params | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Params) : null);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

function toolOutput(item: Params): string {
  const error = record(item.error);
  if (error) return text(error.message);
  const content = record(item.result)?.content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => text(record(part)?.text)).filter((t) => t !== '').join('\n');
}

function itemEvents(method: string, item: Params | null): ChatEvent[] {
  if (!item) return [];
  if (method === 'item/started' && item.type === 'reasoning') return [{ type: 'thinking' }];
  if (item.type !== 'mcpToolCall') return [];
  const id = text(item.id);
  if (method === 'item/started') return [{ type: 'tool_call', id, name: text(item.tool), input: item.arguments ?? null }];
  return [withImages({ type: 'tool_result', id, output: toolOutput(item), isError: item.status === 'failed' }, record(item.result)?.content)];
}

function turnEnded(turn: Params | null): ChatEvent {
  if (turn?.status !== 'failed') return { type: 'turn_ended', outcome: 'done' };
  const error = record(turn.error);
  if (error?.codexErrorInfo === 'unauthorized') {
    return {
      type: 'turn_ended',
      outcome: 'error',
      message: signedOutChatMessage('codex'),
    };
  }
  const why = text(error?.message);
  return { type: 'turn_ended', outcome: 'error', message: 'Codex could not finish this reply.', ...(why ? { detail: why } : {}) };
}

/** The chat events for one notification on the chat's thread; [] when the chat shows nothing for it. */
export function chatEventsFor(method: string, params: Params): ChatEvent[] {
  switch (method) {
    case 'item/agentMessage/delta': {
      const delta = text(params.delta);
      return delta === '' ? [] : [{ type: 'text_delta', text: delta }];
    }
    // The reasoning summary is the thinking Codex shares; its raw reasoning text is left out.
    case 'item/reasoning/summaryTextDelta': {
      const delta = text(params.delta);
      return delta === '' ? [] : [{ type: 'thinking_delta', text: delta }];
    }
    case 'item/reasoning/summaryPartAdded':
      return typeof params.summaryIndex === 'number' && params.summaryIndex > 0 ? [{ type: 'thinking_delta', text: '\n\n' }] : [];
    case 'item/started':
    case 'item/completed':
      return itemEvents(method, record(params.item));
    case 'turn/completed':
      return [turnEnded(record(params.turn))];
    default:
      return [];
  }
}
