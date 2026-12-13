// The faint lines a chat shows when its model, effort, approval mode or vault reach changes after the
// first message, and the two pointers between a chat and the one it continued in. Pure: no Node or DOM
// imports, so the desktop's transcript and the phone (through the vectors) show the same words.
//
// Rules: nothing before the chat's first message (the settings it starts with are not changes); a
// model note only for a model event marked `switched`, since a provider also names the model it runs
// on when it starts; nothing when the value stays the same, or when the chat had none before (a chat
// saved before chats had approval modes carries on in Ask). Model and effort take effect from the next
// message, so while a reply runs the note says what that reply finishes on.

import type { ApprovalMode, ChatEvent, ChatMessage, ChatProvider, ChatTranscript } from './chat-events.js';
import { modelLabel, PROVIDER_NAMES } from './chat-model-menu.js';
import { defaultEffort, effortLabel, type ChatEffort } from './chat-effort.js';
import { readReach, type VaultReach } from './vault-reach.js';

const MODE_NAMES: Record<ApprovalMode, string> = { ask: 'Ask', ask_for_changes: 'Ask for changes', full_auto: 'Full auto' };

const RUNNING_ON = 'The reply that is running finishes on';
const RUNNING_AT = 'The reply that is running finishes at';
const ALL_VAULTS = 'All open vaults';

function hasUserMessage(messages: readonly ChatMessage[]): boolean {
  return messages.some((m) => m.role === 'user' || (m.role === 'part' && hasUserMessage(m.hidden)));
}

function effortName(provider: ChatProvider, effort: ChatEffort | null): string {
  const level = effort ?? defaultEffort(provider);
  return level === null ? 'Default' : effortLabel(level);
}

function reachNames(reach: VaultReach): string {
  return reach.kind === 'all' ? ALL_VAULTS : reach.vaults.map((v) => v.name).join(', ');
}

const reachKey = (reach: VaultReach): string => (reach.kind === 'all' ? '*' : reach.vaults.map((v) => v.id).join('\n'));

/** The line a change shows in the chat as `t` stands before the event; null when it shows none. */
export function changeNote(t: ChatTranscript, event: ChatEvent): string | null {
  if (!hasUserMessage(t.messages)) return null;
  switch (event.type) {
    case 'model': {
      if (event.switched !== true || event.current === t.model) return null;
      const to = `Switched to ${modelLabel(t.provider, event.current, event.choices)}.`;
      return t.running ? `${to} ${RUNNING_ON} ${modelLabel(t.provider, t.model, t.modelChoices)}.` : to;
    }
    case 'effort': {
      const before = effortName(t.provider, t.effort);
      const after = effortName(t.provider, event.current);
      if (before === after) return null;
      return t.running ? `Effort set to ${after}. ${RUNNING_AT} ${before}.` : `Effort set to ${after}.`;
    }
    case 'approval_mode':
      return t.approvalMode === null || t.approvalMode === event.mode ? null : `Approval mode: ${MODE_NAMES[event.mode]}.`;
    case 'vault_reach': {
      const reach = readReach(event.reach);
      return reachKey(t.reach) === reachKey(reach) ? null : `Can reach: ${reachNames(reach)}.`;
    }
    default:
      return null;
  }
}

/** The pointer a `continued` event shows: on the new chat, where it came from; on the old one, where it went. */
export function continuedNote(event: Extract<ChatEvent, { type: 'continued' }>): string {
  if ('from' in event) return `Continued from ${event.name}`;
  return `Continued in a new ${PROVIDER_NAMES[event.provider]} chat`;
}
