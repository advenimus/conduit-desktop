// What a Codex chat shows for each notification Codex sends about its thread, in the chat events
// shared by Claude and Codex chats.

import { providerHelp } from '../providers/provider-help.js';

/**
 * The provider-neutral chat events. Kept here, in the same shape, until the shared chat module joins
 * this file; only the kinds a Codex chat sends are listed.
 */
export type ChatEvent =
  | { type: 'user_message'; text: string }
  | { type: 'text_delta'; text: string }
  | { type: 'thinking' }
  | { type: 'tool_call'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; output: string; isError: boolean }
  | { type: 'turn_ended'; outcome: 'done' }
  | { type: 'turn_ended'; outcome: 'error'; message: string }
  | { type: 'notice'; text: string }
  | { type: 'ended'; message?: string };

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
  return [{ type: 'tool_result', id, output: toolOutput(item), isError: item.status === 'failed' }];
}

function turnEnded(turn: Params | null): ChatEvent {
  if (turn?.status !== 'failed') return { type: 'turn_ended', outcome: 'done' };
  const error = record(turn.error);
  if (error?.codexErrorInfo === 'unauthorized') {
    return {
      type: 'turn_ended',
      outcome: 'error',
      message: `Codex is not signed in, or its sign-in has ended. ${providerHelp('codex', 'tested', { state: 'signed-out' })?.replace(/\.$/, '')}, then send the message again.`,
    };
  }
  const why = text(error?.message);
  return { type: 'turn_ended', outcome: 'error', message: why ? `Codex could not finish the reply: ${why}` : 'Codex could not finish the reply.' };
}

/** The chat events for one notification on the chat's thread; [] when the chat shows nothing for it. */
export function chatEventsFor(method: string, params: Params): ChatEvent[] {
  switch (method) {
    case 'item/agentMessage/delta': {
      const delta = text(params.delta);
      return delta === '' ? [] : [{ type: 'text_delta', text: delta }];
    }
    case 'item/started':
    case 'item/completed':
      return itemEvents(method, record(params.item));
    case 'turn/completed':
      return [turnEnded(record(params.turn))];
    default:
      return [];
  }
}
