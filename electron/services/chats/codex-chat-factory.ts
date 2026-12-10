// A Codex chat in the chat host. Its thread on the shared Codex app-server opens with the first
// message, as a Claude chat's process starts with its first message; a refusal (no Codex, a version
// too old, settings Codex did not accept) rejects that message with the reason. A rewind forks the
// thread at the turn before the message (`thread/fork`, which keeps the original whole), and a
// switch back resumes the thread the hidden part kept. Conduit never deletes a Codex thread: forks
// stay in the user's own Codex history like every other Conduit chat.

import type { ChatEvent } from './chat-events.js';
import type { ProviderChat, ProviderChatFactory, ProviderChatResumer } from './chat-host.js';
import { applyLineEvent, NO_LINES, type AgentLine, type ChatLines } from './chat-lines.js';
import { usableConversation } from './chat-record.js';
import { chatName } from './chat-name.js';
import type { ChatRef } from '../request-caller.js';
import { readEffort, type ChatEffort } from './chat-effort.js';

/** One Codex thread open for a chat; `turnIds` maps the id of each message it sent to its Codex turn. */
export interface CodexThreadChat extends ProviderChat {
  readonly threadId: string;
  setEffort(effort: ChatEffort | null): Promise<void>;
  readonly turnIds: ReadonlyMap<string, string>;
}

interface CodexTurnInfo {
  id: string;
  text: string | null;
}

interface OpenOptions {
  model: string | null;
  effort: ChatEffort | null;
  onEvent: (event: ChatEvent) => void;
  /** The chat the thread belongs to, as its questions name it. */
  chat: () => ChatRef;
}

export interface CodexChatOpener {
  start(options: OpenOptions): Promise<CodexThreadChat>;
  resume(options: OpenOptions & { threadId: string }): Promise<{ chat: CodexThreadChat; turns: CodexTurnInfo[] }>;
  fork(options: OpenOptions & { threadId: string; lastTurnId: string }): Promise<{ chat: CodexThreadChat; turns: CodexTurnInfo[] }>;
  listTurns(threadId: string): Promise<CodexTurnInfo[]>;
}

const CLOSED = 'This chat was closed.';
const BUSY = 'Wait for the reply to finish, then rewind.';
const NOT_REWOUND = 'Codex could not go back to that message. The chat is as it was.';
const NO_PART = 'That hidden part can no longer be switched back to.';

/** The turn text Codex got for a message the chat shows as `text`: the same, or with context told ahead of it. */
const sameMessage = (turnText: string | null, text: string) => turnText !== null && (turnText === text || turnText.endsWith(`\n\n${text}`));

class CodexLinesChat implements ProviderChat {
  private chat: CodexThreadChat | null = null;
  private opening: Promise<CodexThreadChat> | null = null;
  private closed = false;
  /** The Codex turn of each message, by its id, as far as known. */
  private readonly turnIds = new Map<string, string>();
  /** The user's own words in the chat's first message, which name the chat in its questions. */
  private firstMessage: string | null = null;

  constructor(
    private readonly opener: CodexChatOpener,
    private readonly emit: (event: ChatEvent) => void,
    private readonly model: string | null,
    private readonly chatId: string,
    private lines: ChatLines = NO_LINES,
    private effort: ChatEffort | null = null,
  ) {}

  private readonly chatRef = (): ChatRef => ({ id: this.chatId, name: chatName('codex', this.firstMessage ?? this.lines.current.messages[0]?.text ?? null) });

  get running(): boolean {
    return this.opening !== null || (this.chat?.running ?? false);
  }

  async send(text: string, ownWords: string = text): Promise<void> {
    if (this.closed) throw new Error(CLOSED);
    this.firstMessage ??= ownWords;
    const chat = this.chat ?? (await this.opened());
    await chat.send(text);
  }

  async interrupt(): Promise<void> {
    await this.chat?.interrupt();
  }

  /** Changes the effort for the next replies: the open thread takes it with its next turn, and a thread opened later opens at it. */
  async setEffort(effort: ChatEffort | null): Promise<void> {
    if (this.closed) throw new Error(CLOSED);
    readEffort('codex', effort, this.model);
    this.effort = effort;
    await this.chat?.setEffort(effort);
    this.onEvent({ type: 'effort', current: effort });
    const id = this.chat?.threadId ?? usableConversation(this.lines.current)?.conversationId;
    if (id) this.onEvent({ type: 'conversation', id, model: this.model, ...(effort ? { effort } : {}) });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.chat?.close();
  }

  /** Lets go of the thread while no reply runs; the next message resumes it. */
  suspend(): void {
    if (this.closed || this.running) return;
    this.detach();
  }

  /** Opens the thread of the line in front now, so a refusal shows at once. */
  async open(): Promise<void> {
    await this.opened();
  }

  /**
   * Forks the thread at the turn before `messageId`, so the agent remembers only what came before it;
   * the thread as it was stays whole as the hidden part `part`. Before the first message there is
   * nothing to keep, so the next message starts a new thread. Nothing the agent did is undone.
   */
  async rewind(messageId: string, part: string): Promise<void> {
    this.ready();
    const before = this.lines;
    const line = before.current;
    const at = line.messages.findIndex((m) => m.id === messageId);
    const conversation = usableConversation(line);
    const lastTurnId = at > 0 ? this.turnOf(line.messages[at - 1].id) : null;
    if (at === -1 || (at > 0 && (!conversation || !lastTurnId))) throw new Error(NOT_REWOUND);
    this.detach();
    this.lines = applyLineEvent(before, { type: 'rewound', id: part, messageId, at: 0 });
    if (!conversation || !lastTurnId) return;
    try {
      this.chat = await this.forked(conversation, lastTurnId, line);
    } catch (err) {
      this.lines = before;
      console.warn('[codex-chat] the rewind did not fork:', err);
      throw new Error(NOT_REWOUND);
    }
  }

  /** Resumes the thread the hidden part `part` kept; the line in front becomes that part. */
  async switchBack(part: string): Promise<void> {
    this.ready();
    const before = this.lines;
    if (!before.hidden.has(part)) throw new Error(NO_PART);
    this.detach();
    this.lines = applyLineEvent(before, { type: 'switched_back', id: part, at: 0 });
    try {
      await this.opened();
    } catch (err) {
      this.lines = before;
      throw err;
    }
  }

  private ready(): void {
    if (this.closed) throw new Error(CLOSED);
    if (this.running) throw new Error(BUSY);
  }

  /** What the open thread says reaches the chat, and keeps the lines in step. */
  private readonly onEvent = (event: ChatEvent): void => {
    this.lines = applyLineEvent(this.lines, event);
    this.emit(event);
  };

  private turnOf(messageId: string | null): string | null {
    if (messageId === null) return null;
    return this.turnIds.get(messageId) ?? this.chat?.turnIds.get(messageId) ?? null;
  }

  /** Closes the open thread, keeping what it knew of its turns. */
  private detach(): void {
    const chat = this.chat;
    this.chat = null;
    if (!chat) return;
    for (const [message, turn] of chat.turnIds) this.turnIds.set(message, turn);
    chat.close();
  }

  /**
   * A fork of the hidden line's thread up to `lastTurnId`. It counts only once the original still
   * holds the line's latest turn, so the hidden part stays reachable; until then what the fork says
   * is held back, so a fork that does not count names no conversation.
   */
  private async forked(conversation: { conversationId: string; model: string | null }, lastTurnId: string, hidden: AgentLine): Promise<CodexThreadChat> {
    const held: ChatEvent[] = [];
    let counts = false;
    const onEvent = (event: ChatEvent) => (counts ? this.onEvent(event) : held.push(event));
    const { chat } = await this.opener.fork({ threadId: conversation.conversationId, lastTurnId, model: conversation.model, effort: this.effort, onEvent, chat: this.chatRef });
    try {
      const latest = [...hidden.messages].reverse().map((m) => this.turnOf(m.id)).find((turn) => turn !== null);
      const kept = await this.opener.listTurns(conversation.conversationId);
      if (!kept.some((turn) => turn.id === latest)) throw new Error('the original thread no longer holds its latest turn');
    } catch (err) {
      chat.close();
      throw err;
    }
    counts = true;
    for (const event of held) this.onEvent(event);
    return chat;
  }

  private async opened(): Promise<CodexThreadChat> {
    this.opening ??= this.openLine();
    try {
      const chat = await this.opening;
      if (this.closed) {
        chat.close();
        throw new Error(CLOSED);
      }
      this.chat = chat;
      return chat;
    } finally {
      this.opening = null;
    }
  }

  /** The thread of the line in front: resumed when it has one, else a new one. */
  private async openLine(): Promise<CodexThreadChat> {
    const line = this.lines.current;
    const conversation = usableConversation(line);
    if (!conversation) return this.opener.start({ model: this.model, effort: this.effort, onEvent: this.onEvent, chat: this.chatRef });
    const { chat, turns } = await this.opener.resume({ threadId: conversation.conversationId, model: conversation.model, effort: this.effort, onEvent: this.onEvent, chat: this.chatRef });
    this.learnTurns(line, turns);
    return chat;
  }

  /**
   * Matches the line's messages to the thread's turns (newest first from Codex) by position, when
   * there are as many and each turn holds its message; otherwise those messages stay without a turn,
   * and going back to after them is refused.
   */
  private learnTurns(line: AgentLine, newestFirst: readonly CodexTurnInfo[]): void {
    if (line.messages.every((m) => this.turnOf(m.id) !== null)) return;
    const turns = [...newestFirst].reverse();
    if (turns.length !== line.messages.length || !line.messages.every((m, i) => sameMessage(turns[i].text, m.text))) return;
    line.messages.forEach((m, i) => {
      if (m.id !== null) this.turnIds.set(m.id, turns[i].id);
    });
  }
}

export function codexChatFactory(chats: CodexChatOpener): ProviderChatFactory {
  return (chatId, emit, { model, effort }) => new CodexLinesChat(chats, emit, model, chatId, NO_LINES, effort ?? null);
}

/** A saved Codex chat opens its thread again at once, so a refusal shows before the user types. */
export function codexChatResumer(chats: CodexChatOpener): ProviderChatResumer {
  return async (chatId, emit, { conversationId, model, effort, lines = NO_LINES }) => {
    const current = { ...lines.current, conversation: { id: conversationId, model, ...(effort ? { effort } : {}) } };
    const chat = new CodexLinesChat(chats, emit, model, chatId, { ...lines, current }, effort ?? null);
    await chat.open();
    return chat;
  };
}
