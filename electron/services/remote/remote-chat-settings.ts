/**
 * The model, effort, approval mode and vault reach a phone shows and changes, built by the same menu
 * code as the desktop's message box (chats/chat-model-menu.ts) so both offer the same choices under the
 * same rules. The phone keeps no list of its own: New chat reads `newChatModels` in `host.info`, and an
 * open chat reads `chatSettings` with `chat.settings`. The chat's header state and paused banner
 * (`chatState`) are read the way the desktop's chat pane reads them, and worded by the same modules.
 */

import type { ApprovalMode, ChatEvent, ChatProvider, ChatTranscript } from '../chats/chat-events.js';
import { approvalModeOptions, type ModeOption } from '../chats/approval-mode-words.js';
import { modesUnderLock } from '../ai/full-auto-lock.js';
import { pausedChat } from '../chats/chat-pause.js';
import { pausedWords } from '../chats/paused-words.js';
import { defaultEffort, effortsFor, type ChatEffort } from '../chats/chat-effort.js';
import { defaultEffortFor, startingChoice, type ChatDefaults } from '../chats/chat-defaults.js';
import { reachRows, type ReachRow, type ReachVault } from '../chats/vault-reach.js';
import {
  EFFORT_HINT,
  NO_EFFORT,
  PROVIDER_NAMES,
  buttonParts,
  chatMenu,
  effortOptions,
  startingRows,
  type EffortOption,
  type ModelGroup,
} from '../chats/chat-model-menu.js';

/** A model a new chat can start on, with the efforts it takes and the effort it starts at (Settings, Chats and agents, New chats). */
export interface RemoteStartingModel {
  readonly value: string | null;
  readonly label: string;
  readonly description: string | null;
  readonly efforts: readonly ChatEffort[];
  readonly effort: ChatEffort | null;
}

export interface RemoteProviderModels {
  readonly label: string;
  /** What a new chat on this provider starts on. */
  readonly model: string | null;
  readonly effort: ChatEffort | null;
  /** The level a chat runs at when none is picked; null: the provider's own, the Default entry. */
  readonly defaultEffort: ChatEffort | null;
  readonly rows: readonly RemoteStartingModel[];
  /** Every Effort entry; a model offers Default and the levels in its `efforts`. */
  readonly effortOptions: readonly EffortOption[];
}

export interface RemoteNewChatModels {
  /** The provider a new chat starts on (Settings, Chats and agents, New chats); null: the phone's own pick. */
  readonly provider: ChatProvider | null;
  readonly models: Readonly<Record<ChatProvider, RemoteProviderModels>>;
  readonly effortHint: string;
  readonly noEffort: string;
}

function providerModels(defaults: ChatDefaults, provider: ChatProvider): RemoteProviderModels {
  const { model, effort } = startingChoice(defaults, provider);
  const rows = startingRows(provider).map((row) => ({
    value: row.value,
    label: row.label,
    description: row.description ?? null,
    efforts: effortsFor(provider, row.value, []),
    effort: defaultEffortFor(defaults, provider, row.value),
  }));
  return {
    label: PROVIDER_NAMES[provider],
    model,
    effort,
    defaultEffort: defaultEffort(provider),
    rows,
    effortOptions: effortOptions(provider, effortsFor(provider, null, [])),
  };
}

export function newChatModels(defaults: ChatDefaults): RemoteNewChatModels {
  return {
    provider: defaults.provider,
    models: { claude: providerModels(defaults, 'claude'), codex: providerModels(defaults, 'codex') },
    effortHint: EFFORT_HINT,
    noEffort: NO_EFFORT,
  };
}

export interface RemoteModelGroup {
  readonly provider: ChatProvider;
  readonly label: string;
  readonly rows: ReadonlyArray<{ readonly value: string | null; readonly label: string; readonly description: string | null; readonly disabled: boolean; readonly more: boolean; readonly checked: boolean }>;
  readonly note: string | null;
  readonly signIn: string | null;
}

/** `chat.settings`: what the chat's model button, approval mode and "Can reach" show, and whether each can change. */
export interface RemoteChatSettings {
  readonly chatId: string;
  readonly provider: ChatProvider;
  /** The chat no longer runs on the host (it ended, or it is saved and not open): nothing changes until it carries on. */
  readonly ended: boolean;
  /** A reply is in flight. */
  readonly busy: boolean;
  readonly button: { readonly provider: string; readonly model: string; readonly effort: string | null };
  /** The chat's own provider only: a started chat keeps its provider. A list, so older phones read it unchanged. */
  readonly groups: readonly RemoteModelGroup[];
  readonly effort: { readonly value: ChatEffort | null; readonly disabled: boolean; readonly options: readonly EffortOption[] } | null;
  readonly effortHint: string;
  readonly noEffort: string;
  /** Null for a chat saved before chats had one. */
  readonly approvalMode: ApprovalMode | null;
  readonly reach: { readonly kind: 'all' | 'chosen'; readonly rows: readonly ReachRow[] };
}

function remoteGroup(group: ModelGroup): RemoteModelGroup {
  return {
    provider: group.provider,
    label: PROVIDER_NAMES[group.provider],
    rows: group.rows.map((row) => ({
      value: row.value,
      label: row.label,
      description: row.description ?? null,
      disabled: row.disabled === true,
      more: row.more === true,
      checked: group.checked !== undefined && group.checked === row.value,
    })),
    note: group.note ?? null,
    signIn: group.signIn ?? null,
  };
}

/** The chat as the desktop's message box shows it once it started; `t` is folded from its saved events, ended unless it runs here. */
export function chatSettings(chatId: string, t: ChatTranscript, busy: boolean, openVaults: readonly ReachVault[]): RemoteChatSettings {
  const { groups, effort } = chatMenu(t, { started: true });
  return {
    chatId,
    provider: t.provider,
    ended: t.ended,
    busy,
    button: buttonParts(t),
    groups: groups.map(remoteGroup),
    effort: effort && { value: effort.value, disabled: effort.disabled === true, options: effortOptions(t.provider, effort.levels) },
    effortHint: EFFORT_HINT,
    noEffort: NO_EFFORT,
    approvalMode: t.approvalMode,
    reach: { kind: t.reach.kind, rows: reachRows(t.reach, openVaults) },
  };
}

export type RemoteChatStatus = 'ready' | 'running' | 'needs_you' | 'paused' | 'ended';

/** Whether the chat reads and saves memories: off for this chat, off for every chat (Settings), or on. */
export type RemoteChatMemory = 'on' | 'off_chat' | 'off_settings';

export interface RemotePausedBanner {
  readonly title: string;
  readonly lines: readonly string[];
  /** The vault a lock paused the chat for, and whether it is open again; null when Conduit closing paused it. */
  readonly vault: { readonly name: string; readonly open: boolean } | null;
}

/** `chat.settings`' header and banner part: what the desktop's chat header and paused banner show. */
export interface RemoteChatState {
  readonly status: RemoteChatStatus;
  /** The chat no longer runs here and its record names a conversation to carry on: `chat.continue` carries it on. */
  readonly continuable: boolean;
  readonly memory: RemoteChatMemory;
  readonly title: string;
  readonly modes: readonly ModeOption[];
  readonly paused: RemotePausedBanner | null;
}

export interface ChatStateInput {
  /** The chat folded as the desktop folds one it opens: ended unless it runs here. */
  readonly t: ChatTranscript;
  readonly events: readonly ChatEvent[];
  /** The chat is open on this computer. */
  readonly live: boolean;
  readonly busy: boolean;
  /** Questions waiting on the user in this chat. */
  readonly questions: number;
  /** Settings, Memory: whether chats use memory at all. */
  readonly useMemory: boolean;
  /** The chat list's title: the user's name for it, else its first message; null before one. */
  readonly title: string | null;
  readonly openVaults: ReadonlyArray<{ readonly id: string }>;
  /** Whether the user allowed Full auto in Settings; the phone is offered it only then. */
  readonly fullAutoAllowed: boolean;
}

function pausedBanner(input: ChatStateInput): RemotePausedBanner | null {
  // As the desktop's chat pane: a chat open here is not paused, nor one with no conversation to carry on.
  const paused = input.live || !input.t.continuable ? null : pausedChat(input.events);
  if (paused === null) return null;
  const lock = paused.lock;
  const open = lock !== undefined && input.openVaults.some((v) => v.id === lock.vault.id);
  const { title, lines } = pausedWords(paused, open);
  return { title, lines, vault: lock ? { name: lock.vault.name, open } : null };
}

function statusOf(input: ChatStateInput, paused: boolean): RemoteChatStatus {
  if (paused) return 'paused';
  if (input.questions > 0) return 'needs_you';
  if (input.busy) return 'running';
  return input.t.ended ? 'ended' : 'ready';
}

/** The chat's header state, memory tag, title and paused banner, read as the desktop's chat pane reads them. */
export function chatState(input: ChatStateInput): RemoteChatState {
  const paused = pausedBanner(input);
  return {
    status: statusOf(input, paused !== null),
    continuable: input.t.ended && input.t.continuable,
    memory: input.live && input.t.memoryOff ? 'off_chat' : input.useMemory ? 'on' : 'off_settings',
    title: input.title ?? 'Chat',
    modes: modesUnderLock(approvalModeOptions(), input.fullAutoAllowed),
    paused,
  };
}
