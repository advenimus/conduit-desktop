/**
 * The tool calls of Conduit's own chats that the user allowed. A chat's MCP server sends its
 * requests with the chat's session token; the main process runs one only while a pass the user's
 * answer opened covers it: same chat, same vault, same asset, and the tool the user allowed or a
 * look request that tool makes on the way. A risky command runs only under a pass for that exact
 * text, and while no agent sent anything else into the session. A pass ends with the call's result, the turn or the chat.
 */

import { answerCovers } from '../ai/answered-risk.js';
import type { ToolClass } from '../ai/tool-classes.js';
import type { ChatRef } from '../request-caller.js';
import type { NotedApproval } from '../action-log/action-record.js';
import type { ChatProvider } from './chat-events.js';

export type { ChatRef };

export interface ToolCallPass {
  readonly toolUseId: string;
  /** The MCP tool the user allowed, without the server prefix. */
  readonly tool: string;
  /** The vault the question named (its question id). */
  readonly vaultId: string;
  /** The session or entry the call acts on, by id; null when it names none. */
  readonly targetId: string | null;
  /** The risky command the user allowed, whole. Absent or null: the call runs none, so the pass covers none. */
  readonly riskyText?: string | null;
  /** What agents had sent into the session when the user was asked. Absent: a yes to a risky command ends with the next input. */
  readonly inputs?: number;
  /** What opened the pass, for the action log: the chat's mode, or the user's answer. Absent: an answer of Once. */
  readonly allowedBy?: NotedApproval;
}

/** One request on the socket, as the pass check sees it. */
export interface PassedRequest {
  /** The MCP tool that sends the request; null for a request no tool sends. */
  readonly tool: string | null;
  readonly toolClass: ToolClass;
  readonly vaultId: string | null;
  readonly targetId: string | null;
  /** The risky command the request runs, whole; null when it runs none. */
  readonly riskyText: string | null;
  /** What agents sent into the session so far, as a count. */
  readonly inputs: number;
}

/** Tools whose change goes out as another tool's request. */
const SENDS_AS: Readonly<Record<string, string>> = Object.freeze({ entry_edit_notes: 'entry_update_notes' });

function sameTool(pass: ToolCallPass, request: PassedRequest): boolean {
  return request.tool === pass.tool || (Object.hasOwn(SENDS_AS, pass.tool) && SENDS_AS[pass.tool] === request.tool);
}

export function passCovers(pass: ToolCallPass, request: PassedRequest): boolean {
  if (request.vaultId !== pass.vaultId) return false;
  if (request.targetId !== null && request.targetId !== pass.targetId) return false;
  if (request.toolClass === 'look') return true;
  return sameTool(pass, request) && answerCovers({ riskyText: pass.riskyText ?? null, inputs: pass.inputs ?? 0 }, request);
}

/** The passes of one chat; `release` when the chat ends. */
export interface PassBook {
  /** The provider of the chat that holds the book; null when not given. */
  readonly provider: ChatProvider | null;
  open(pass: ToolCallPass): void;
  close(toolUseId: string): void;
  closeAll(): void;
  release(): void;
}

interface Registered {
  readonly chat: () => ChatRef;
  readonly provider: ChatProvider | null;
  readonly passes: Map<string, ToolCallPass>;
}

export class ToolCallPasses {
  private readonly byToken = new Map<string, Registered>();
  /** Tokens of chats that ended: anything still sent with one is refused. */
  private readonly endedTokens = new Set<string>();

  /** `chat` is read each time: a chat's name follows its first message. */
  register(token: string, chat: () => ChatRef, provider: ChatProvider | null = null): PassBook {
    const entry: Registered = { chat, provider, passes: new Map() };
    this.byToken.set(token, entry);
    return {
      provider,
      open: (pass) => {
        entry.passes.set(pass.toolUseId, pass);
      },
      close: (toolUseId) => {
        entry.passes.delete(toolUseId);
      },
      closeAll: () => entry.passes.clear(),
      // A released entry is no longer looked up by its token, so its passes cover nothing from then on.
      release: () => {
        if (this.byToken.get(token) !== entry) return;
        this.byToken.delete(token);
        this.endedTokens.add(token);
      },
    };
  }

  // Tokens arrive as whatever the caller sent; only a registered string ever matches.
  ended(token: unknown): boolean {
    return this.endedTokens.has(token as string);
  }

  chatOf(token: unknown): ChatRef | null {
    const entry = this.byToken.get(token as string);
    return entry ? entry.chat() : null;
  }

  providerOf(token: unknown): ChatProvider | null {
    return this.byToken.get(token as string)?.provider ?? null;
  }

  covers(token: unknown, request: PassedRequest): boolean {
    return this.coverOf(token, request) !== null;
  }

  /** The pass that covers the request; null when none does. */
  coverOf(token: unknown, request: PassedRequest): ToolCallPass | null {
    const entry = this.byToken.get(token as string);
    if (!entry) return null;
    return [...entry.passes.values()].find((pass) => passCovers(pass, request)) ?? null;
  }
}

export const toolCallPasses = new ToolCallPasses();
