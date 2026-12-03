// What a chat's provider did, in one shape for Claude and Codex alike, and the transcript the chat
// pane folds those events into. The main process sends ChatEventEnvelopes on CHAT_EVENT_CHANNEL; the
// renderer applies them with applyChatEvent. Pure: no Node or DOM imports, so both sides share it.

export type ChatProvider = 'claude' | 'codex';

export const CHAT_EVENT_CHANNEL = 'chat:event';

/** A model the chat can change to, as its provider names it. */
export interface ModelChoice {
  value: string;
  label: string;
  description?: string;
}

export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

/**
 * A picture a tool returned, for example a screenshot, as base64. A saved one is dropped after 30
 * days (expired) or can be gone sooner: deleted by the user, or no longer readable.
 */
export type ChatImage = { kind: 'image'; mediaType: ImageMediaType; data: string } | { kind: 'removed'; reason: 'expired' | 'gone' };

export type ChatEvent =
  /** The user's message reached the provider; a turn starts. `context` labels what Conduit told the chat ahead of it. */
  | { type: 'user_message'; text: string; context?: string }
  /** More of the agent's reply text, in order. */
  | { type: 'text_delta'; text: string }
  /** The agent started thinking. Providers do not always share the text, so none is carried. */
  | { type: 'thinking' }
  | { type: 'tool_call'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; output: string; isError: boolean; images?: ChatImage[] }
  | { type: 'turn_ended'; outcome: 'done' }
  | { type: 'turn_ended'; outcome: 'error'; message: string }
  /** How the provider is signed in, for example "Claude subscription". */
  | { type: 'sign_in'; label: string }
  /** The model the chat runs on (null: the provider's default) and the ones it can change to. */
  | { type: 'model'; current: string | null; choices: ModelChoice[] }
  /** A note for the user, for example that the provider version is newer than tested. */
  | { type: 'notice'; text: string }
  /** The provider process is gone; the chat takes no more messages. */
  | { type: 'ended'; message?: string }
  /**
   * The provider's own id for this conversation (a Codex thread) and the model it runs on, so a saved
   * chat can continue on it after a restart. Not secret. The latest one counts.
   */
  | { type: 'conversation'; id: string; model: string | null }
  /**
   * A tool call waits for the user's answer. `id` is the tool call's id; the tool, its input and the
   * vault are kept so the question can be asked again after a restart. The card itself comes from
   * the approval queue.
   */
  | { type: 'question'; id: string; tool: string; input: unknown; kind: QuestionKind; vault: { id: string; name: string }; detail: QuestionToolDetail }
  | { type: 'question_answered'; id: string; choice: 'once' | 'deny'; note: string | null }
  /** The question went away unanswered and nothing ran. */
  | { type: 'question_taken_down'; id: string; reason: QuestionTakenDown };

export type QuestionKind = 'normal' | 'always_ask';

export type QuestionTakenDown = 'chat_closed' | 'process_ended' | 'agent_stopped';

/** What a question says about a tool call: the tool, its class, the asset by name and the action in the agent's words. */
export interface QuestionToolDetail {
  type: 'tool_call';
  tool: string;
  tool_class: 'look' | 'act' | 'always-ask';
  target: string | null;
  summary: string | null;
}

export interface ChatEventEnvelope {
  chatId: string;
  event: ChatEvent;
}

export type AgentBlock =
  | { kind: 'text'; text: string }
  | { kind: 'thinking' }
  | { kind: 'tool'; id: string; name: string; input: unknown; status: 'running' | 'done' | 'error'; output?: string; images?: ChatImage[] };

export type ChatMessage =
  | { role: 'user'; id: string; text: string; context?: string }
  | { role: 'agent'; id: string; blocks: AgentBlock[] }
  | { role: 'note'; id: string; tone: 'info' | 'error'; text: string };

export interface ChatTranscript {
  provider: ChatProvider;
  messages: ChatMessage[];
  /** A turn is in flight. */
  running: boolean;
  /** The provider process is gone. */
  ended: boolean;
  /** The provider named a conversation the chat can continue on once it ended. */
  continuable: boolean;
  signIn: string | null;
  /** The model the chat runs on; null: the provider's default. */
  model: string | null;
  /** The models it can change to; empty while the provider has not listed any. */
  modelChoices: ModelChoice[];
}

export function newTranscript(provider: ChatProvider, model: string | null = null): ChatTranscript {
  return { provider, messages: [], running: false, ended: false, continuable: false, signIn: null, model, modelChoices: [] };
}

const nextId = (t: ChatTranscript): string => `m${t.messages.length}`;

type NewMessage = ChatMessage extends infer M ? (M extends ChatMessage ? Omit<M, 'id'> : never) : never;

function withMessage(t: ChatTranscript, message: NewMessage): ChatTranscript {
  return { ...t, messages: [...t.messages, { ...message, id: nextId(t) } as ChatMessage] };
}

/** The transcript with one more block in the current agent message (a new one when the last message is not the agent's). */
function withAgentBlocks(t: ChatTranscript, change: (blocks: AgentBlock[]) => AgentBlock[]): ChatTranscript {
  const last = t.messages[t.messages.length - 1];
  if (last?.role === 'agent') {
    return { ...t, messages: [...t.messages.slice(0, -1), { ...last, blocks: change(last.blocks) }] };
  }
  return withMessage(t, { role: 'agent', blocks: change([]) });
}

function appendText(blocks: AgentBlock[], text: string): AgentBlock[] {
  const last = blocks[blocks.length - 1];
  if (last?.kind === 'text') return [...blocks.slice(0, -1), { kind: 'text', text: last.text + text }];
  return [...blocks, { kind: 'text', text }];
}

function finishTool(blocks: AgentBlock[], { id, output, isError, images }: Extract<ChatEvent, { type: 'tool_result' }>): AgentBlock[] {
  const pictures = images && images.length > 0 ? { images } : {};
  return blocks.map((b) => (b.kind === 'tool' && b.id === id ? { ...b, status: isError ? 'error' : 'done', output, ...pictures } : b));
}

export function applyChatEvent(t: ChatTranscript, event: ChatEvent): ChatTranscript {
  switch (event.type) {
    case 'user_message':
      return { ...withMessage(t, event.context ? { role: 'user', text: event.text, context: event.context } : { role: 'user', text: event.text }), running: true };
    case 'text_delta':
      return withAgentBlocks(t, (blocks) => appendText(blocks, event.text));
    case 'thinking':
      return withAgentBlocks(t, (blocks) => [...blocks, { kind: 'thinking' }]);
    case 'tool_call':
      return withAgentBlocks(t, (blocks) => [...blocks, { kind: 'tool', id: event.id, name: event.name, input: event.input, status: 'running' }]);
    case 'tool_result':
      return withAgentBlocks(t, (blocks) => finishTool(blocks, event));
    case 'turn_ended': {
      const ended = { ...t, running: false };
      return event.outcome === 'error' ? withMessage(ended, { role: 'note', tone: 'error', text: event.message }) : ended;
    }
    case 'sign_in':
      return { ...t, signIn: event.label };
    case 'model':
      return { ...t, model: event.current, modelChoices: event.choices };
    case 'notice':
      return withMessage(t, { role: 'note', tone: 'info', text: event.text });
    case 'ended': {
      const ended = { ...t, running: false, ended: true };
      return event.message ? withMessage(ended, { role: 'note', tone: 'error', text: event.message }) : ended;
    }
    case 'conversation':
      return t.continuable ? t : { ...t, continuable: true };
    // The waiting card comes from the approval queue; the tool call's result shows what the answer did.
    case 'question':
    case 'question_answered':
    case 'question_taken_down':
      return t;
  }
}

/** The transcript with every picture shown as no longer kept, after the user deleted them. */
export function withoutScreenshots(t: ChatTranscript): ChatTranscript {
  const gone = (images: ChatImage[]): ChatImage[] => images.map((image) => (image.kind === 'image' ? { kind: 'removed', reason: 'gone' } : image));
  const messages = t.messages.map((m) =>
    m.role === 'agent' ? { ...m, blocks: m.blocks.map((b) => (b.kind === 'tool' && b.images ? { ...b, images: gone(b.images) } : b)) } : m,
  );
  return { ...t, messages };
}

export function applyChatEvents(t: ChatTranscript, events: readonly ChatEvent[]): ChatTranscript {
  return events.reduce(applyChatEvent, t);
}
