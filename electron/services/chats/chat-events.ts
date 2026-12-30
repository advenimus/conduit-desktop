// What a chat's provider did, in one shape for Claude and Codex alike, and the transcript the chat
// pane folds those events into. The main process sends ChatEventEnvelopes on CHAT_EVENT_CHANNEL; the
// renderer applies them with applyChatEvent. Pure: no Node or DOM imports, so both sides share it.

import type { ApprovalMode } from '../ai/approval-mode-name.js';
import type { ChatEffort } from './chat-effort.js';
import { rewound, switchedBack } from './chat-rewind.js';
import { ALL_OPEN_VAULTS, readReach, type VaultReach } from './vault-reach.js';
import { pausedLine } from './vault-pause-note.js';
import { lateRunLine } from '../scheduled/run-notes.js';
import type { MemoryChange } from '../memory/memory-model.js';
import { changeNote } from './chat-change-notes.js';

export type { MemoryChange };

export type { VaultReach };

export type { ApprovalMode };

export type ChatProvider = 'claude' | 'codex';

export const CHAT_EVENT_CHANNEL = 'chat:event';

/** Tells the window a chat's waiting messages, as a WaitingListEnvelope, each time they change. */
export const CHAT_QUEUE_CHANNEL = 'chat:queue';

/** Why nobody can act on a waiting message any more: another screen, or the agent, was first. */
export const WAITING_GONE = 'That message is not waiting any more.';
export const WAITING_ON_ITS_WAY = 'That message is already being sent.';

/** A message the user sent while a reply ran, which the agent has not read as far as Conduit knows. */
export interface WaitingMessage {
  readonly id: string;
  readonly text: string;
  /** 'sending': on its way to the agent, so nobody can change it. 'unsure': the agent may already have read it, so only the user sends it again, by itself. */
  readonly state: 'waiting' | 'sending' | 'unsure';
  /** Kept from before a restart with a secret taken out of its words, so it goes nowhere until the user edited it. */
  readonly needsEdit?: true;
}

/** A chat's waiting messages, oldest first. `held`: none goes out until the user says so. */
export interface WaitingList {
  readonly held: boolean;
  readonly messages: readonly WaitingMessage[];
  /** The agent can read them during the reply that runs, after its current step; absent: only once the reply ended. */
  readonly midReply?: true;
}

export interface WaitingListEnvelope extends WaitingList {
  readonly chatId: string;
}

/** A model the chat can change to, as its provider names it. */
export interface ModelChoice {
  value: string;
  label: string;
  description?: string;
  /** The efforts the model accepts, when its provider listed them; empty: none. Absent: not known. */
  efforts?: readonly ChatEffort[];
}

export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

/**
 * A picture a tool returned, for example a screenshot, as base64. A saved one is dropped after 30
 * days (expired) or can be gone sooner: deleted by the user, or no longer readable.
 */
export type ChatImage = { kind: 'image'; mediaType: ImageMediaType; data: string } | { kind: 'removed'; reason: 'expired' | 'gone' };

export type ChatEvent =
  /**
   * The user's message reached the provider; a turn starts. `context` labels what Conduit told the chat
   * ahead of it. `id` names the message for a rewind; absent where the provider cannot rewind.
   * `midReply`: the agent read it during the reply that runs, so no turn starts; it has no `id`, and
   * `waitingIds` names the waiting messages it was.
   */
  | { type: 'user_message'; text: string; context?: string; id?: string; midReply?: true; waitingIds?: readonly string[] }
  /** More of the agent's reply text, in order. */
  | { type: 'text_delta'; text: string }
  /** The agent started thinking. */
  | { type: 'thinking' }
  /** More of the thinking's text, in order, when the provider shares it (often it does not). */
  | { type: 'thinking_delta'; text: string }
  | { type: 'tool_call'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; id: string; output: string; isError: boolean; images?: ChatImage[] }
  | { type: 'turn_ended'; outcome: 'done' }
  /** `message` is plain words for the user; `detail` is what the provider said, shown only on request. */
  | { type: 'turn_ended'; outcome: 'error'; message: string; detail?: string }
  /** How the provider is signed in, for example "Claude subscription". */
  | { type: 'sign_in'; label: string }
  /**
   * The model the chat runs on (null: the provider's default) and the ones it can change to.
   * `switched`: the user changed it; it takes effect from the next message.
   */
  | { type: 'model'; current: string | null; choices: ModelChoice[]; switched?: true }
  /** The effort the chat runs at (null: the provider's default), when it starts and whenever it changes. */
  | { type: 'effort'; current: ChatEffort | null }
  /** A note for the user, for example that the provider version is newer than tested. */
  | { type: 'notice'; text: string }
  /** The provider process is gone; the chat takes no more messages. */
  | { type: 'ended'; message?: string; detail?: string }
  /**
   * The provider's own id for this conversation (a Codex thread), the model it runs on and the effort
   * it runs at (absent: the provider's default), so a saved chat can continue on them after a
   * restart. Not secret. The latest one counts.
   */
  | { type: 'conversation'; id: string; model: string | null; effort?: ChatEffort }
  /**
   * A tool call waits for the user's answer. `id` is the tool call's id; the tool, its input and the
   * vault are kept so the question can be asked again after a restart. The card itself comes from
   * the approval queue.
   */
  | { type: 'question'; id: string; tool: string; input: unknown; kind: QuestionKind; vault: { id: string; name: string }; detail: QuestionToolDetail }
  /** `by`: where the answer came from; absent in chats saved before it was kept. */
  | { type: 'question_answered'; id: string; choice: 'once' | 'asset_in_chat' | 'deny'; note: string | null; by?: QuestionAnswerSource }
  /**
   * A question with no tool call row to fold into (a secret a call reveals or types, a Codex question
   * no running call matched) was answered: it leaves a one-line receipt where it stood. `id` is the
   * question's request id; `title` its card's title.
   */
  | { type: 'question_receipt'; id: string; title: string; choice: 'once' | 'asset_in_chat' | 'deny'; note: string | null; by: QuestionAnswerSource }
  /** The chat's approval mode, when it starts and whenever it changes. */
  | { type: 'approval_mode'; mode: ApprovalMode }
  /** "This asset in this chat": that kind of action on that asset, in that vault, runs for the rest of the chat. */
  | { type: 'asset_allowed'; vault_id: string; asset_id: string; tool_class: 'look' | 'act' }
  /** The question went away unanswered and nothing ran. */
  | { type: 'question_taken_down'; id: string; reason: QuestionTakenDown }
  /** The chat went back to before the user's message `messageId`; that message and the rest became the hidden part `id`. */
  | { type: 'rewound'; id: string; messageId: string; at: number }
  /** The hidden part `id` shows again and the agent remembers it; what followed its marker becomes that part. */
  | { type: 'switched_back'; id: string; at: number }
  /** Which open vaults the chat can reach, when it starts limited and whenever it changes. */
  | { type: 'vault_reach'; reach: VaultReach }
  /** The chat was started with "Don't use memory": it loads and saves no memories. Fixed for the chat. */
  | { type: 'memory_off' }
  /** The chat is a run of the scheduled chat `schedule_id`, started for the run time `due` (ms); `late`: it started well after that time. Not secret. */
  | { type: 'scheduled_run'; schedule_id: string; due: number; late?: true }
  /**
   * A vault the chat used locked: the chat stopped and waits for Continue. `closed` names its sessions
   * in that vault that closed with it (none when another device took the vault: they stay up).
   */
  | { type: 'paused'; reason: 'vault_locked'; vault: PausedVault; cause: VaultLockCause; closed: { id: string; name: string }[] }
  /**
   * The memories the chat got with its first message: how many, and how many vaults in its
   * reach were locked or could not be read, so their memories were left out, and how many more the
   * load cap left out (absent when none, and in chats saved before the cap).
   */
  | { type: 'memories_loaded'; count: number; locked: number; unreadable: number; leftOut?: number; unreadVaults?: number; failed?: true }
  /** The agent saved, edited or forgot a memory; `id` names the note its Undo refers to. */
  | { type: 'memory_changed'; id: string; change: MemoryChange }
  /** The user undid the note `id`. */
  | { type: 'memory_undone'; id: string }
  /** The user kept the team memory the note `id` saved or changed, which was waiting for review. */
  | { type: 'memory_kept'; id: string }
  /** Conduit offers a small personal vault for memories about the user; `id` names the card. */
  | { type: 'memory_home_offered'; id: string }
  /** The user answered the card `id`: Not now, or the vault was made and is the memory home. */
  | { type: 'memory_home_answered'; id: string; answer: 'declined' | 'created' };

/** The vault a chat paused for: enough to name it and to unlock it again from the chat. */
export interface PausedVault {
  /** Its id among the open vaults: a personal vault's lineage id, a team vault's id. */
  id: string;
  name: string;
  kind: 'personal' | 'team';
  /** A personal vault's file. */
  path: string | null;
}

/** 'locked': a lock here (the user, idle, screen lock, sign-out); the others: the vault locked here because of what happened elsewhere. */
export type VaultLockCause = 'locked' | 'open_elsewhere' | 'not_owner' | 'update_required';

export type QuestionKind = 'normal' | 'always_ask';

export type QuestionTakenDown = 'chat_closed' | 'process_ended' | 'agent_stopped';

/**
 * Where an answer came from: this computer's window or a notification, a paired phone (`phone` its
 * name; `verified`: signed with the phone's approval key, which takes Face ID, Touch ID or the
 * passcode), or Conduit itself (a vault locked, the agent stopped waiting).
 */
export interface QuestionAnswerSource {
  via: 'window' | 'notice' | 'phone' | 'conduit';
  phone: string | null;
  verified: boolean;
  /** For a phone's answer, the pairing link it came on; absent from hosts before it was kept. */
  linkId?: string;
}

/** How a question ended: the answer and who gave it, or `stopped` when it went away unanswered. */
export type QuestionOutcome =
  | { choice: 'once' | 'asset_in_chat' | 'deny'; note: string | null; by: QuestionAnswerSource | null }
  | { choice: 'stopped'; note: null; by: null };

/** What a question says about a tool call: the tool, its class, the asset by name and the action in the agent's words. */
export interface QuestionToolDetail {
  type: 'tool_call';
  tool: string;
  tool_class: 'look' | 'act' | 'always-ask';
  target: string | null;
  summary: string | null;
}

/**
 * What the window is told as it happens: the chat's events, and `continued`, a saved chat open here again.
 * That one is never saved, so a paired phone, which is sent only saved events, never gets it.
 */
export type LiveChatEvent = ChatEvent | { type: 'continued' };

export const isSavedEvent = (event: LiveChatEvent): event is ChatEvent => event.type !== 'continued';

export interface ChatEventEnvelope {
  chatId: string;
  event: LiveChatEvent;
  /** What is saved in the event's place, and so shown everywhere but in this window: its words as they were scrubbed when they were typed. */
  saveAs?: ChatEvent;
  /** The event's number in its chat, counted over this run of the app, as the window is sent it. */
  seq?: number;
}

export type AgentBlock =
  | { kind: 'text'; text: string }
  /** `text`: what the provider shared of the thinking; absent when it shared none. */
  | { kind: 'thinking'; text?: string }
  | {
      kind: 'tool';
      id: string;
      name: string;
      input: unknown;
      /** cut_off: the reply or the chat ended before the call's result came, so it may or may not have run. */
      status: 'running' | 'done' | 'error' | 'cut_off';
      output?: string;
      images?: ChatImage[];
      /** What the question about the call said; absent when none was asked. */
      asked?: { toolClass: QuestionToolDetail['tool_class']; target: string | null; summary: string | null };
      /** The user denied the call, or its question went away: it did not run. */
      refused?: true;
      /** How the question about the call ended; absent when none was asked or it still waits. */
      answer?: QuestionOutcome;
    };

export type ChatMessage =
  | { role: 'user'; id: string; text: string; context?: string; messageId?: string }
  | { role: 'agent'; id: string; blocks: AgentBlock[] }
  | { role: 'note'; id: string; tone: 'info' | 'error'; text: string; detail?: string }
  /** The line above the first message about the memories the chat got. */
  | { role: 'memories'; id: string; count: number; locked: number; unreadable: number; leftOut?: number; unreadVaults?: number; failed?: true }
  /** "Memory saved" or "Memory forgotten", with Undo; `note` is the memory_changed event's id. */
  | { role: 'memory'; id: string; note: string; change: MemoryChange; undone: boolean; kept?: true }
  /** The card offering a small personal vault for memories about the user; `offer` is the memory_home_offered event's id. */
  | { role: 'memory_offer'; id: string; offer: string; status: 'open' | 'declined' | 'created' }
  /** What became of a question that had no tool call row: one line where its card stood. */
  | { role: 'receipt'; id: string; title: string; answer: QuestionOutcome }
  /** A marker where the chat was rewound (or switched back): the messages behind it are hidden, read only. */
  | { role: 'part'; id: string; how: 'rewound' | 'switched_back'; at: number; hidden: ChatMessage[] };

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
  /** The effort the chat runs at; null: the provider's default. */
  effort: ChatEffort | null;
  /** The chat's approval mode; null for a chat saved before chats had one. */
  approvalMode: ApprovalMode | null;
  /** Which open vaults the chat can reach. */
  reach: VaultReach;
  /** The chat was started with memory off. */
  memoryOff: boolean;
}

export function newTranscript(
  provider: ChatProvider,
  model: string | null = null,
  approvalMode: ApprovalMode | null = null,
  reach: VaultReach = ALL_OPEN_VAULTS,
  effort: ChatEffort | null = null,
  memoryOff = false,
): ChatTranscript {
  return { provider, messages: [], running: false, ended: false, continuable: false, signIn: null, model, modelChoices: [], effort, approvalMode, reach, memoryOff };
}

/** The next free message id; after a rewind cut the list short, the ids of the messages kept stay unique. */
function nextId(t: ChatTranscript): string {
  const taken = new Set(t.messages.map((m) => m.id));
  let n = t.messages.length;
  while (taken.has(`m${n}`)) n += 1;
  return `m${n}`;
}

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

/** Thinking text belongs to the thinking block it follows; text with none before it starts one. */
function appendThinking(blocks: AgentBlock[], text: string): AgentBlock[] {
  const last = blocks[blocks.length - 1];
  if (last?.kind === 'thinking') return [...blocks.slice(0, -1), { kind: 'thinking', text: (last.text ?? '') + text }];
  return [...blocks, { kind: 'thinking', text }];
}

function finishTool(blocks: AgentBlock[], { id, output, isError, images }: Extract<ChatEvent, { type: 'tool_result' }>): AgentBlock[] {
  const pictures = images && images.length > 0 ? { images } : {};
  return blocks.map((b) => (b.kind === 'tool' && b.id === id ? { ...b, status: isError ? 'error' : 'done', output, ...pictures } : b));
}

/** Where the agent message holding the call `id` is, -1 when none does: a note or a message the agent read meanwhile can follow it. */
function messageOfCall(t: ChatTranscript, id: string): number {
  return t.messages.reduce((at, m, i) => (m.role === 'agent' && m.blocks.some((b) => b.kind === 'tool' && b.id === id) ? i : at), -1);
}

/** The transcript with the blocks of the agent message at `at` changed. */
function withBlocksAt(t: ChatTranscript, at: number, change: (blocks: AgentBlock[]) => AgentBlock[]): ChatTranscript {
  return { ...t, messages: t.messages.map((m, i) => (i === at && m.role === 'agent' ? { ...m, blocks: change(m.blocks) } : m)) };
}

/** A result finishes its call in the message that holds it. */
function withToolResult(t: ChatTranscript, event: Extract<ChatEvent, { type: 'tool_result' }>): ChatTranscript {
  const at = messageOfCall(t, event.id);
  if (at === -1) return withAgentBlocks(t, (blocks) => finishTool(blocks, event));
  return withBlocksAt(t, at, (blocks) => finishTool(blocks, event));
}

/** The tool call `id`, changed; the transcript as it is when that call is not there. */
function withTool(t: ChatTranscript, id: string, change: Partial<Extract<AgentBlock, { kind: 'tool' }>>): ChatTranscript {
  const at = messageOfCall(t, id);
  if (at === -1) return t;
  return withBlocksAt(t, at, (blocks) => blocks.map((b) => (b.kind === 'tool' && b.id === id ? { ...b, ...change } : b)));
}

const STOPPED: QuestionOutcome = { choice: 'stopped', note: null, by: null };

/** Every call still waiting for its result, hidden parts included, shown as cut off: no reply runs to bring it. */
function cutOff(t: ChatTranscript): ChatTranscript {
  const waiting = (m: ChatMessage): boolean =>
    m.role === 'part' ? m.hidden.some(waiting) : m.role === 'agent' && m.blocks.some((b) => b.kind === 'tool' && b.status === 'running');
  const change = (m: ChatMessage): ChatMessage => {
    if (!waiting(m)) return m;
    if (m.role === 'part') return { ...m, hidden: m.hidden.map(change) };
    if (m.role !== 'agent') return m;
    return { ...m, blocks: m.blocks.map((b) => (b.kind === 'tool' && b.status === 'running' ? { ...b, status: 'cut_off' } : b)) };
  };
  return t.messages.some(waiting) ? { ...t, messages: t.messages.map(change) } : t;
}

/** An error note: the plain words, with what the provider said kept to show on request. */
function errorNote(text: string, detail: string | undefined): Omit<Extract<ChatMessage, { role: 'note' }>, 'id'> {
  return { role: 'note', tone: 'error', text, ...(detail ? { detail } : {}) };
}

/** The transcript after the event; once no reply runs, no call shows as running. */
export function applyChatEvent(t: ChatTranscript, event: LiveChatEvent): ChatTranscript {
  const note = isSavedEvent(event) ? changeNote(t, event) : null;
  const folded = foldEvent(t, event);
  const next = note === null ? folded : withMessage(folded, { role: 'note', tone: 'info', text: note });
  return next.running ? next : cutOff(next);
}

function foldEvent(t: ChatTranscript, event: LiveChatEvent): ChatTranscript {
  switch (event.type) {
    case 'user_message':
      return {
        ...withMessage(t, { role: 'user', text: event.text, ...(event.context ? { context: event.context } : {}), ...(event.id ? { messageId: event.id } : {}) }),
        running: event.midReply ? t.running : true,
      };
    case 'text_delta':
      return withAgentBlocks(t, (blocks) => appendText(blocks, event.text));
    case 'thinking':
      return withAgentBlocks(t, (blocks) => [...blocks, { kind: 'thinking' }]);
    case 'thinking_delta':
      return withAgentBlocks(t, (blocks) => appendThinking(blocks, event.text));
    case 'tool_call':
      return withAgentBlocks(t, (blocks) => [...blocks, { kind: 'tool', id: event.id, name: event.name, input: event.input, status: 'running' }]);
    case 'tool_result':
      return withToolResult(t, event);
    case 'turn_ended': {
      const ended = { ...t, running: false };
      return event.outcome === 'error' ? withMessage(ended, errorNote(event.message, event.detail)) : ended;
    }
    case 'sign_in':
      return { ...t, signIn: event.label };
    case 'model':
      return { ...t, model: event.current, modelChoices: event.choices };
    case 'effort':
      return { ...t, effort: event.current };
    case 'approval_mode':
      return { ...t, approvalMode: event.mode };
    case 'vault_reach':
      return { ...t, reach: readReach(event.reach) };
    case 'memory_off':
      return { ...t, memoryOff: true };
    case 'notice':
      return withMessage(t, { role: 'note', tone: 'info', text: event.text });
    case 'ended': {
      const ended = { ...t, running: false, ended: true };
      return event.message ? withMessage(ended, errorNote(event.message, event.detail)) : ended;
    }
    case 'continued':
      return { ...t, ended: false };
    // The model the conversation runs on: a Codex chat never lists models, so this is how a saved one knows its own.
    case 'conversation':
      return { ...t, model: event.model, continuable: true };
    // The waiting card comes from the approval queue; the call keeps what was asked and whether it was refused.
    case 'question':
      return withTool(t, event.id, { asked: { toolClass: event.detail.tool_class, target: event.detail.target, summary: event.detail.summary } });
    case 'question_answered': {
      const answer: QuestionOutcome = { choice: event.choice, note: event.note, by: event.by ?? null };
      return withTool(t, event.id, event.choice === 'deny' ? { refused: true, answer } : { answer });
    }
    case 'question_taken_down':
      return withTool(t, event.id, { refused: true, answer: STOPPED });
    case 'question_receipt':
      return withMessage(t, { role: 'receipt', title: event.title, answer: { choice: event.choice, note: event.note, by: event.by } });
    case 'rewound':
      return rewound(t, event);
    case 'switched_back':
      return switchedBack(t, event);
    case 'scheduled_run':
      return event.late === true ? withMessage(t, { role: 'note', tone: 'info', text: lateRunLine(event.due) }) : t;
    case 'asset_allowed':
      return t;
    case 'paused':
      return withMessage({ ...t, running: false, ended: true }, { role: 'note', tone: 'info', text: pausedLine(event) });
    case 'memories_loaded':
      return withMessage(t, { role: 'memories', count: event.count, locked: event.locked, unreadable: event.unreadable, ...(event.leftOut ? { leftOut: event.leftOut } : {}), ...(event.unreadVaults ? { unreadVaults: event.unreadVaults } : {}), ...(event.failed ? { failed: true as const } : {}) });
    case 'memory_changed':
      return withMessage(t, { role: 'memory', note: event.id, change: event.change, undone: false });
    case 'memory_undone':
      return markNote(t, event.id, { undone: true });
    case 'memory_kept':
      return markNote(t, event.id, { kept: true });
    case 'memory_home_offered':
      return withMessage(t, { role: 'memory_offer', offer: event.id, status: 'open' });
    case 'memory_home_answered':
      return mapMessages(t, (m) => (m.role === 'memory_offer' && m.offer === event.id ? { ...m, status: event.answer } : m));
  }
}

/** The transcript with `change` applied to every message, hidden parts included. */
function mapMessages(t: ChatTranscript, change: (m: ChatMessage) => ChatMessage): ChatTranscript {
  const deep = (m: ChatMessage): ChatMessage => (m.role === 'part' ? { ...m, hidden: m.hidden.map(deep) } : change(m));
  return { ...t, messages: t.messages.map(deep) };
}

/** The chat's card offering a personal vault for memories, wherever it is; null when it never had one. */
export function memoryOfferOf(t: ChatTranscript): { id: string; status: 'open' | 'declined' | 'created' } | null {
  const found = (messages: readonly ChatMessage[]): { id: string; status: 'open' | 'declined' | 'created' } | null => {
    for (const m of messages) {
      if (m.role === 'memory_offer') return { id: m.offer, status: m.status };
      if (m.role === 'part') {
        const inside = found(m.hidden);
        if (inside) return inside;
      }
    }
    return null;
  };
  return found(t.messages);
}

/** The memory note `note` shown as undone or kept, wherever it is, hidden parts included. */
function markNote(t: ChatTranscript, note: string, mark: { undone: true } | { kept: true }): ChatTranscript {
  return mapMessages(t, (m) => (m.role === 'memory' && m.note === note ? { ...m, ...mark } : m));
}

/** The transcript with every picture shown as no longer kept, after the user deleted them. */
export function withoutScreenshots(t: ChatTranscript): ChatTranscript {
  const gone = (images: ChatImage[]): ChatImage[] => images.map((image) => (image.kind === 'image' ? { kind: 'removed', reason: 'gone' } : image));
  const change = (m: ChatMessage): ChatMessage => {
    if (m.role === 'part') return { ...m, hidden: m.hidden.map(change) };
    if (m.role !== 'agent') return m;
    return { ...m, blocks: m.blocks.map((b) => (b.kind === 'tool' && b.images ? { ...b, images: gone(b.images) } : b)) };
  };
  return { ...t, messages: t.messages.map(change) };
}

export function applyChatEvents(t: ChatTranscript, events: readonly LiveChatEvent[]): ChatTranscript {
  return events.reduce(applyChatEvent, t);
}

/** A saved chat's transcript, ended unless the chat is open here: Continue records nothing, so an old end stays in the record. */
export function endedUnlessLive(t: ChatTranscript, live: boolean): ChatTranscript {
  return live ? { ...t, ended: false } : applyChatEvent(t, { type: 'ended' });
}
