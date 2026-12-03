// What a chat a vault lock paused says: the line the user sees where it paused, and the note the
// agent gets when the user continues it. Pure, so both sides share it.

import type { ChatEvent, VaultLockCause } from './chat-events.js';
import type { VaultPause } from './chat-pause.js';

/** The label the user sees on the message that carried the note. */
export const VAULT_PAUSE_LABEL = 'Conduit told the agent the vault was locked';

const ELSEWHERE: Record<Exclude<VaultLockCause, 'locked'>, { user: string; agent: string }> = {
  open_elsewhere: { user: 'was opened on another device', agent: 'it was opened on another device' },
  not_owner: { user: 'now belongs to another account', agent: 'it now belongs to another account' },
  update_required: { user: 'needs a newer version of Conduit', agent: 'it needs a newer version of Conduit' },
};

function listed(names: readonly string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The note in the chat where it paused. */
export function pausedLine(event: Extract<ChatEvent, { type: 'paused' }>): string {
  const name = event.vault.name;
  if (event.cause !== 'locked') return `${name} ${ELSEWHERE[event.cause].user}, so it locked here and this chat paused. Its sessions stay open.`;
  const closed = event.closed.map((s) => s.name);
  if (closed.length === 0) return `${name} was locked, so this chat paused.`;
  return `${name} was locked, so this chat paused. The ${closed.length === 1 ? 'session' : 'sessions'} to ${listed(closed)} closed.`;
}

/** The message the agent gets on Continue: the note, then the user's own words, or a request to carry on. */
export function vaultPauseNote(pause: VaultPause, closed: readonly { id: string; name: string | null }[], openNow: boolean, ownWords: string | null): string {
  const vault = `the vault "${pause.vault.name}"`;
  const what =
    pause.cause === 'locked'
      ? `Context from Conduit: ${vault} was locked while you were working, so Conduit paused this chat.`
      : `Context from Conduit: ${vault} locked on this computer while you were working because ${ELSEWHERE[pause.cause].agent}, so Conduit paused this chat.`;
  const sessions =
    pause.cause !== 'locked'
      ? ['Your sessions in it stayed open.']
      : closed.length === 0
        ? []
        : [`These sessions in it closed: ${closed.map((s) => `${s.name ?? 'a session'} (${s.id})`).join(', ')}. Open a new one if you still need it.`];
  const now = openNow ? `The vault "${pause.vault.name}" is open again.` : `The vault "${pause.vault.name}" is still locked; ask the user to unlock it if you need it.`;
  const note = [what, ...sessions, now].join(' ');
  return ownWords === null ? `${note} Carry on where you left off.` : `${note}\n\n${ownWords}`;
}
