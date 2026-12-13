// Turns the Agent SDK's messages for one Claude process into ChatEvents. With partial messages on,
// text and thinking arrive twice: as stream deltas, then inside the whole assistant message. The
// deltas win; a whole message only adds what was not streamed (a provider that sent no deltas).
// Thinking text is often left out by the provider: the block then streams empty deltas only.

import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { ChatEvent } from './chat-events.js';
import { withImages } from './chat-images.js';
import { isSignInFailure, signedOutChatMessage } from '../ai/providers/provider-help.js';

type Block = { type: string; text?: string; thinking?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; is_error?: boolean; content?: unknown };

type StreamEvent = { type: string; message?: { id?: string }; content_block?: Block; delta?: { type: string; text?: string; thinking?: string } };

function toolOutput(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b): b is { type: 'text'; text: string } => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n');
}

function failure(msg: Record<string, unknown>): string {
  const errors = Array.isArray(msg.errors) ? msg.errors.filter((e): e is string => typeof e === 'string') : [];
  if (errors.length > 0) return errors.join('\n');
  if (typeof msg.result === 'string' && msg.result !== '') return msg.result;
  return `The turn ended with ${String(msg.subtype ?? 'an error')}.`;
}

export class ClaudeStream {
  private messageId: string | null = null;
  private readonly streamed = new Set<string>();
  private signInFailed = false;

  events(msg: SDKMessage): ChatEvent[] {
    switch (msg.type) {
      case 'stream_event':
        return this.streamEvent(msg.event as StreamEvent);
      case 'assistant':
        return this.assistant(msg.message as { id?: string; content?: Block[] }, msg.error);
      case 'user':
        return this.toolResults(msg.message as { content?: unknown });
      case 'result': {
        const result = msg as unknown as Record<string, unknown>;
        if (!result.is_error) return [{ type: 'turn_ended', outcome: 'done' }];
        const detail = failure(result);
        const signedOut = this.signInFailed || isSignInFailure(detail);
        this.signInFailed = false;
        return [{ type: 'turn_ended', outcome: 'error', message: signedOut ? signedOutChatMessage('claude') : 'Claude could not finish this reply.', detail }];
      }
      default:
        return [];
    }
  }

  private streamEvent(event: StreamEvent): ChatEvent[] {
    if (event.type === 'message_start') {
      this.messageId = event.message?.id ?? null;
      return [];
    }
    if (event.type === 'content_block_start' && event.content_block?.type === 'thinking') {
      this.streamed.add(`${this.messageId}:thinking`);
      return [{ type: 'thinking' }];
    }
    if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta' && event.delta.text) {
      this.streamed.add(`${this.messageId}:text`);
      return [{ type: 'text_delta', text: event.delta.text }];
    }
    if (event.type === 'content_block_delta' && event.delta?.type === 'thinking_delta' && event.delta.thinking) {
      return [{ type: 'thinking_delta', text: event.delta.thinking }];
    }
    return [];
  }

  private assistant(message: { id?: string; content?: Block[] }, error?: string): ChatEvent[] {
    // The sign-in refusal arrives as an assistant message of plain words; the turn's error line says it better.
    if (error === 'authentication_failed') {
      this.signInFailed = true;
      return [];
    }
    const events: ChatEvent[] = [];
    for (const block of message.content ?? []) {
      const streamed = this.streamed.has(`${message.id}:${block.type}`);
      if (block.type === 'text' && block.text && !streamed) events.push({ type: 'text_delta', text: block.text });
      else if (block.type === 'thinking' && !streamed) events.push({ type: 'thinking' }, ...(block.thinking ? [{ type: 'thinking_delta' as const, text: block.thinking }] : []));
      else if (block.type === 'tool_use' && block.id) events.push({ type: 'tool_call', id: block.id, name: block.name ?? '', input: block.input });
    }
    return events;
  }

  private toolResults(message: { content?: unknown }): ChatEvent[] {
    if (!Array.isArray(message.content)) return [];
    return (message.content as Block[])
      .filter((b) => b.type === 'tool_result' && typeof b.tool_use_id === 'string')
      .map((b) => withImages({ type: 'tool_result', id: b.tool_use_id!, output: toolOutput(b.content), isError: b.is_error === true }, b.content));
  }
}
