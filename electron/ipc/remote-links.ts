/**
 * Serving the phones paired to this computer: one relay link per pairing of the signed-in account,
 * kept up as the account signs in, out or pairs another phone. Each request reaches the chats through
 * the desktop's own chat code (remote-chats.ts) and goes in the action log under the phone's name.
 */

import { app } from 'electron';
import { randomBytes, randomUUID } from 'node:crypto';
import { writeAction } from '../services/action-log/action-sink.js';
import { appSavedChatsTap } from '../services/chats/app-saved-chats.js';
import type { ChatEvent } from '../services/chats/chat-events.js';
import { isUsable } from '../services/open-vaults.js';
import { relayLinkUrl } from '../services/pairing/relay-address.js';
import { RelayLink } from '../services/relay/relay-link.js';
import { openRelaySocket } from '../services/relay/relay-socket.js';
import { createHostLinks, type HostLinks } from '../services/remote/host-links.js';
import { remoteActionRecord } from '../services/remote/remote-action.js';
import { onQuestionsChanged } from '../services/remote/question-changes.js';
import { AppState } from '../services/state.js';
import { vaultNameOf } from '../services/vault-name.js';
import { appChatDeps } from './chats.js';
import { computerName, pairingLinks, pairingRelayBase } from './pairing-parts.js';
import { createRemoteChats } from './remote-chats.js';

/** Events that change a chat's row in the list: it started, asks, stopped, or moved. */
const LIST_EVENTS: ReadonlySet<ChatEvent['type']> = new Set([
  'user_message',
  'turn_ended',
  'paused',
  'ended',
  'question',
  'question_answered',
  'question_taken_down',
  'rewound',
  'switched_back',
]);
/** Bytes of the key the call tags are made with; a new one each run, so no tag outlives it. */
const CALL_KEY_BYTES = 32;
/** Changes that come together are told once. */
const CHANGED_AFTER_MS = 250;

let links: HostLinks | null = null;

/** Brings the links in line with the signed-in account's pairings, as after a phone was paired. */
export function syncRemoteLinks(): Promise<void> {
  return links?.sync() ?? Promise.resolve();
}

export function registerRemoteLinks(): void {
  const state = AppState.getInstance();
  const auth = state.authService;
  const base = pairingRelayBase();
  const tap = appSavedChatsTap();
  const account = () => auth.getAuthState().user?.id ?? null;
  const chats = createRemoteChats({
    chat: appChatDeps(),
    questions: () => state.approvalQueue.listPending(),
    answer: (requestId, answer) => state.approvalQueue.answer(requestId, answer),
    callKey: randomBytes(CALL_KEY_BYTES),
    hostName: computerName,
    openVaults: () => state.openVaults.list().filter(isUsable).map((open) => ({ id: open.id, name: vaultNameOf(open) })),
    onSaved: tap.onSaved,
  });
  const hostLinks = createHostLinks({
    account,
    links: pairingLinks(),
    openRelay: ({ hostId, linkId, events }) =>
      new RelayLink({
        url: relayLinkUrl(base, { host: hostId, link: linkId, role: 'host' }),
        getJwt: ({ fresh }) => auth.getAccessToken({ fresh }),
        openSocket: openRelaySocket,
        onFrame: events.onFrame,
        onState: events.onState,
        onPeer: events.onPeer,
      }),
    chats,
    log: (entry) => writeAction(remoteActionRecord(entry, { id: randomUUID(), userId: account() })),
    now: () => Date.now(),
  });
  links = hostLinks;

  let timer: ReturnType<typeof setTimeout> | null = null;
  const changedSoon = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      hostLinks.changed();
    }, CHANGED_AFTER_MS);
  };
  tap.onSaved((_chatId, event) => {
    if (LIST_EVENTS.has(event.type)) changedSoon();
  });
  onQuestionsChanged(changedSoon);

  auth.onStateChange(() => void hostLinks.sync());
  app.on('will-quit', () => hostLinks.stop());
  void hostLinks.sync();
}
