/**
 * Serving the phones paired to this computer: one relay link per pairing of the signed-in account,
 * kept up as the account signs in, out or pairs another phone. Each request reaches the chats through
 * the desktop's own chat code (remote-chats.ts) and goes in the action log under the phone's name.
 * A pairing removed on the server is dropped here with its keys, and the window's list is told.
 */

import { app, powerMonitor } from 'electron';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { writeAction } from '../services/action-log/action-sink.js';
import { appSavedChatsTap } from '../services/chats/app-saved-chats.js';
import type { ChatEvent } from '../services/chats/chat-events.js';
import { isUsable } from '../services/open-vaults.js';
import { relayLinkUrl } from '../services/pairing/relay-address.js';
import { RelayLink } from '../services/relay/relay-link.js';
import { lookForSleep, onSystemResume } from '../services/relay/relay-resume.js';
import { openRelaySocket } from '../services/relay/relay-socket.js';
import { createHostLinks, type HostLinks } from '../services/remote/host-links.js';
import { createLastUsedNotes } from '../services/remote/last-used.js';
import { remoteActionRecord } from '../services/remote/remote-action.js';
import { onQuestionPushes, onQuestionsChanged } from '../services/remote/question-changes.js';
import { phonePushes, type PhonePush, type Presence } from '../services/remote/phone-push.js';
import { AppState } from '../services/state.js';
import { vaultNameOf } from '../services/vault-name.js';
import { appChatDeps } from './chats.js';
import { computerName, pairingLinks, pairingRelayBase, relayToken } from './pairing-parts.js';
import { createRemoteChats, type RemoteMemoryAnswers } from './remote-chats.js';
import { providerBlocks } from '../services/remote/provider-blocks.js';
import { CHAT_LIST_CHANGED_EVENT } from '../services/chats/chat-list-event.js';
import { chatListChanged as tellChatListChanged, onChatListChanged } from '../services/chats/chat-list-changes.js';
import { checkProvider } from '../services/ai/providers/provider-check.js';
import { settingsUseMemory } from '../services/memory/app-memory-home.js';
import { createRemoteScheduled } from './remote-scheduled.js';
import { createSessionPictures } from './remote-session-pictures.js';
import { appScheduler, onScheduledChanged } from '../services/scheduled/app-scheduler.js';
import { encodeRgba } from '../services/screen-image.js';
import { openVaultsScrub } from '../services/chats/app-saved-chats.js';
import { readSettings } from './settings.js';
import { teamTrust } from './team-trust-ipc.js';
import { trustedVaults } from './vault-trust.js';
import { hostUnlockState, type HostUnlockState } from '../services/remote/host-state.js';
import { pairingPlanCheck } from '../services/remote/pairing-plan.js';
import { monotonicNow } from '../services/monotonic-clock.js';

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

export const REMOTES_CHANGED_EVENT = 'remotes:changed';

let links: HostLinks | null = null;

/** Brings the links in line with the signed-in account's pairings, as after a phone was paired. */
export function syncRemoteLinks(): Promise<void> {
  return links?.sync() ?? Promise.resolve();
}

/** Tells the window the list of paired phones changed. */
export function remotesChanged(): void {
  AppState.getInstance().getMainWindow()?.webContents.send(REMOTES_CHANGED_EVENT);
}

/** The server's status of each of these links of the signed-in account. */
async function serverStatus(linkIds: readonly string[]): Promise<ReadonlyMap<string, string> | null> {
  const { data, error } = await AppState.getInstance().authService.getDb().from('pairings').select('id,status').in('id', linkIds);
  if (error || !Array.isArray(data)) {
    console.warn('[remote] could not ask which paired phones were removed', { code: error?.code ?? 'bad-answer' });
    return null;
  }
  const status = new Map<string, string>();
  for (const row of data as { id?: unknown; status?: unknown }[]) {
    if (typeof row?.id === 'string' && typeof row.status === 'string') status.set(row.id, row.status);
  }
  return status;
}

/** Whether a trusted vault here is locked, and which: the phone's "host needs unlock". */
function appHostState(state: AppState): HostUnlockState {
  return hostUnlockState({
    records: trustedVaults(),
    fileExists: (p) => fs.existsSync(p),
    isOpen: (id) => {
      const open = state.openVaults.get(id);
      return open !== null && isUsable(open);
    },
    teamTrustAllowed: (id) => teamTrust().allowed(id),
    teamVaultName: (id) => state.openVaults.get(id)?.name ?? null,
  });
}

/** Hands one push to the server, which tells the phones; resolves whether it took it. A push that does not go out is noted. */
function sendPhonePush(state: AppState, push: PhonePush): Promise<boolean> {
  const args = {
    p_host_id: push.hostId,
    p_kind: push.kind,
    ...('requestId' in push ? { p_request_id: push.requestId } : { p_chat_id: push.chatId }),
    ...(push.badge !== undefined ? { p_badge: push.badge } : {}),
  };
  return state.authService
    .getDb()
    .rpc('push_send', args)
    .then(
      ({ error }) => {
        if (error) console.warn('[remote] the server did not send a push to the paired phones', { code: error.code ?? 'error' });
        return !error;
      },
      (err: unknown) => {
        console.warn('[remote] could not ask the server to push to the paired phones', { name: err instanceof Error ? err.name : 'Error' });
        return false;
      },
    );
}

/** Whether the user is at this computer, from powerMonitor as the idle auto-lock (vault-idle.ts) reads it. */
const systemPresence: Presence = {
  idleState: (threshold) => powerMonitor.getSystemIdleState(threshold),
  idleSeconds: () => powerMonitor.getSystemIdleTime(),
  onAway: (listener) => {
    powerMonitor.on('lock-screen', listener);
    powerMonitor.on('suspend', listener);
    return () => {
      powerMonitor.removeListener('lock-screen', listener);
      powerMonitor.removeListener('suspend', listener);
    };
  },
  onResume: (listener) => {
    powerMonitor.on('resume', listener);
    return () => {
      powerMonitor.removeListener('resume', listener);
    };
  },
};

/** `memory`: the desktop's own answers to a chat's memory notes and offer card, shared with its window. */
export function registerRemoteLinks(options: { memory?: RemoteMemoryAnswers } = {}): void {
  const state = AppState.getInstance();
  const auth = state.authService;
  const base = pairingRelayBase();
  const tap = appSavedChatsTap();
  const account = () => auth.getAuthState().user?.id ?? null;
  const openVaultList = () => state.openVaults.list().filter(isUsable).map((open) => ({ id: open.id, name: vaultNameOf(open) }));
  const hostState = () => appHostState(state);
  const plan = pairingPlanCheck({
    auth: () => auth.getAuthState(),
    rpc: (fn, args) => auth.getDb().rpc(fn, args),
    settings: readSettings,
    now: () => Date.now(),
  });
  const scrub = () => openVaultsScrub(state.openVaults);
  const scheduler = appScheduler();
  const chats = createRemoteChats({
    chat: appChatDeps(),
    questions: () => state.approvalQueue.listPending(),
    answer: (requestId, answer, by) => state.approvalQueue.answer(requestId, answer, by),
    callKey: randomBytes(CALL_KEY_BYTES),
    hostName: computerName,
    openVaults: openVaultList,
    onSaved: tap.onSaved,
    hostState,
    sessionPictures: createSessionPictures({
      records: state.mcpConnections,
      terminal: state.terminalManager,
      rdp: state.rdpManager,
      vnc: state.vncManager,
      web: state.webManager,
      encode: encodeRgba,
      scrub,
    }),
    useMemory: settingsUseMemory,
    scheduleNames: () => new Map(scheduler.list().map((c) => [c.id, c.name])),
    providerBlocks: providerBlocks({
      check: (provider, signIn) => checkProvider(provider, { signIn }),
      now: monotonicNow,
      changed: () => holder.links?.hostChanged(),
    }),
    ...(options.memory ? { memory: options.memory } : {}),
    marked: () => tellChatListChanged(),
    terminalChats: () => state.terminalManager.terminalChats(),
  });
  const scheduled = createRemoteScheduled({ scheduler, scrub });
  const notes = createLastUsedNotes({
    now: monotonicNow,
    write: async (linkId) => {
      const { error } = await auth.getDb().rpc('pairing_touch', { p_id: linkId });
      if (error) throw Object.assign(new Error('the server did not note the use'), { name: 'BackendError' });
      remotesChanged();
    },
  });
  const holder: { links: HostLinks | null } = { links: null };
  const pushes = phonePushes({
    hostIds: () => holder.links?.hostIds() ?? [],
    waiting: async () => (await chats.summary()).needsYou.length,
    send: (push) => sendPhonePush(state, push),
    presence: systemPresence,
  });
  const hostLinks = createHostLinks({
    account,
    links: pairingLinks(),
    serverStatus,
    used: (linkId) => notes.used(linkId),
    wrote: (chatId) => pushes.phoneWrote(chatId),
    onDropped: (ids) => {
      ids.forEach((id) => notes.forget(id));
      console.info('[remote] dropped phones removed from the account', { count: ids.length });
      remotesChanged();
    },
    openRelay: ({ hostId, linkId, events }) =>
      new RelayLink({
        url: relayLinkUrl(base, { host: hostId, link: linkId, role: 'host' }),
        getToken: () => relayToken(linkId),
        openSocket: openRelaySocket,
        onResume: onSystemResume,
        lookForSleep,
        onFrame: events.onFrame,
        onState: events.onState,
        onPeer: events.onPeer,
      }),
    chats,
    scheduled,
    pairingAllowed: () => plan.allowed(),
    log: (entry) => writeAction(remoteActionRecord(entry, { id: randomUUID(), userId: account() })),
    now: () => Date.now(),
  });
  links = hostLinks;
  holder.links = hostLinks;

  let timer: ReturnType<typeof setTimeout> | null = null;
  const changedSoon = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      hostLinks.changed();
    }, CHANGED_AFTER_MS);
  };
  // Marks and made names are not chat events: the window and the phones are told the list changed.
  function chatListChanged(): void {
    const win = state.getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send(CHAT_LIST_CHANGED_EVENT);
    changedSoon();
  }
  tap.onSaved((chatId, event) => {
    if (LIST_EVENTS.has(event.type)) changedSoon();
    pushes.chatEvent(chatId, event);
  });
  onQuestionsChanged(changedSoon);
  onChatListChanged(chatListChanged);
  onQuestionPushes(pushes);
  onScheduledChanged(changedSoon);
  state.terminalManager.onTerminalChatsChanged(changedSoon);

  let hostSeen = JSON.stringify([hostState(), openVaultList()]);
  let hostTimer: ReturnType<typeof setTimeout> | null = null;
  state.openVaults.onChange(() => {
    if (hostTimer) return;
    hostTimer = setTimeout(() => {
      hostTimer = null;
      const now = JSON.stringify([hostState(), openVaultList()]);
      if (now === hostSeen) return;
      hostSeen = now;
      hostLinks.hostChanged();
    }, CHANGED_AFTER_MS);
  });

  auth.onStateChange(() => void hostLinks.sync());
  app.on('will-quit', () => hostLinks.stop());
  void hostLinks.sync();
}
