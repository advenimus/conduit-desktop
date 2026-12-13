/**
 * The model, effort, approval mode and vault reach a phone shows and changes, built by the same menu
 * code as the desktop's message box (chats/chat-model-menu.ts) so both offer the same choices under the
 * same rules. The phone keeps no list of its own: New chat reads `newChatModels` in `host.info`, and an
 * open chat reads `chatSettings` with `chat.settings`.
 */

import type { ApprovalMode, ChatProvider, ChatTranscript } from '../chats/chat-events.js';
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

/** A model a new chat can start on, with the efforts it takes and the effort it starts at (Settings, AI, New chats). */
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
  /** The provider a new chat starts on (Settings, AI, New chats); null: the phone's own pick. */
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
  /** The chat's own provider first, then the other provider, whose models start a new chat. */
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
  const { groups, effort } = chatMenu(t, { started: true, busy });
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
