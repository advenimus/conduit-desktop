/**
 * IPC for native chats: start a chat on a provider, send it the user's messages, continue a saved one, rewind it, close it, and list,
 * open, search, pin, archive, name and delete the signed-in account's saved chats. What the chat does
 * comes back as ChatEventEnvelopes on CHAT_EVENT_CHANNEL (published by the chat host).
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import type { ChatHost, ChatStartOptions, SavedChatSource, Submitted, SendNow } from '../services/chats/chat-host.js';
import type { TypedWords } from '../services/chats/typed-words.js';
import type { RewindPlan } from '../services/chats/rewind-plan.js';
import { parseChatContext } from '../services/chats/chat-context.js';
import type { ChatEvent, ChatProvider, WaitingList } from '../services/chats/chat-events.js';
import { readEffort, readLevel, type ChatEffort } from '../services/chats/chat-effort.js';
import { startingChoice, type ChatDefaults } from '../services/chats/chat-defaults.js';
import type { SavedChats, SavedChatsStatus } from '../services/chats/saved-chats.js';
import type { ChatRecorder } from '../services/chats/chat-recorder.js';
import { appSavedChats, openVaultsScrub } from '../services/chats/app-saved-chats.js';
import { NAME_MAX, type ChatMarks, type ChatMarksChange } from '../services/chats/chat-marks.js';
import { createChatSearch, type ChatSearch } from '../services/chats/chat-search.js';
import { chatListChanged } from '../services/chats/chat-list-changes.js';
import { autoDeleteDays, expiredChats } from '../services/chats/chat-auto-delete.js';
import { redactChatEvent } from '../services/chats/chat-redaction.js';
import { removeChatWorkFolder } from '../services/chats/chat-work-folder.js';
import { CHAT_NOT_FOUND, savedResume } from '../services/chats/saved-resume.js';
import { chosenReach, type VaultReach } from '../services/chats/vault-reach.js';
import { chatReaches } from '../services/chats/chat-reach.js';
import { vaultNameOf } from '../services/vault-name.js';
import type { Scrub } from '../services/action-log/action-redaction.js';
import { getDataDir } from '../services/env-config.js';
import { fullAutoAllowed, readSettings, writeSettings } from './settings.js';
import { outsideWindowReplies } from './tray.js';
import { savedChatMode } from '../services/chats/chat-approvals.js';
import { savedMode, type ApprovalMode } from '../services/ai/approval-mode.js';
import { FULL_AUTO_LOCKED, modeUnderLock } from '../services/ai/full-auto-lock.js';
import type { IpcRegistrar } from './sync-errors.js';

export interface ChatIpcDeps {
  host: Pick<ChatHost, 'start' | 'typed' | 'send' | 'submit' | 'interrupt' | 'close' | 'setModel' | 'setEffort' | 'setApprovalMode' | 'setReach' | 'isOpen' | 'isContinuing' | 'begun' | 'isRunning' | 'openSaved' | 'rewindPlan' | 'rewind' | 'switchBack' | 'queue' | 'sendNow'>;
  saved: Pick<SavedChats, 'status' | 'list' | 'sees' | 'read' | 'readNamed' | 'picture' | 'mark' | 'remove' | 'startOver' | 'begin' | 'screenshotCount' | 'deleteScreenshots'>;
  /** What a running chat has not saved yet; absent, a read holds what is saved so far. */
  recorder?: Pick<ChatRecorder, 'unsaved' | 'forget'>;
  /** The signed-in account; null in local mode. */
  viewerId(): string | null;
  search: ChatSearch;
  /** The auto-delete setting in days; 0 is off. */
  autoDeleteDays(): number;
  /** Scrubs the secret values of every usable open vault; null when none is open. */
  scrub(): Scrub | null;
  /** Removes the chat's own working folder, which a deleted chat no longer needs. */
  removeWorkFolder(chatId: string): void;
  now(): number;
  /** Ends the sessions a chat owns when the chat is archived or deleted: closed, or kept as manual sessions. */
  sessions?: { end(chatId: string, close: boolean): Promise<void> };
  /** The approval mode used last, as saved; undefined before any chat picked one. */
  lastApprovalMode(): unknown;
  rememberApprovalMode(mode: ApprovalMode): void;
  /** Whether the user allowed Full auto in Settings. */
  fullAutoAllowed(): boolean;
  /** What a new chat starts on when its start names no model or effort, as Settings > Chats and agents > New chats keeps it. */
  chatDefaults?(): ChatDefaults;
  /** Told when the user writes to a chat from this computer (not the phone); returns a way to take that back if the message did not go. */
  sentFromHere?(chatId: string): () => void;
  /** The vaults a chat may be given: an open vault's name by id (null: not open), and each open chat's reach. */
  reach?: { openVaultName(vaultId: string): string | null; of(chatId: string): VaultReach | null };
  /** Told when the window named, pinned or archived a chat, so paired phones list again. */
  listChanged?(): void;
}

/** One row of the chat list, as the renderer shows it. */
export interface ChatListItem {
  chatId: string;
  provider: ChatProvider;
  title: string | null;
  /** The title is the name a small model made from the first message. */
  autoTitled: boolean;
  createdAt: number;
  updatedAt: number;
  pinned: boolean;
  archived: boolean;
  /** Still open in this app. */
  live: boolean;
  /** A reply is in flight. */
  running: boolean;
  /** Not open here, and its record ends while it was working: Conduit closed under it. It waits for Continue. */
  paused: boolean;
  /** Its last reply ended in an error. */
  failed: boolean;
  /** The scheduled chat this chat is a run of; null for a chat the user started. */
  scheduleId: string | null;
  /** A run of a scheduled chat that started well after its run time. */
  ranLate: boolean;
}

export interface ChatListAnswer {
  status: SavedChatsStatus;
  damaged: number;
  chats: ChatListItem[];
}

export interface LatestSavedChat {
  status: SavedChatsStatus;
  /** Saved chats nobody can be shown, because their header is damaged. */
  damaged: number;
  chat: {
    chatId: string;
    provider: ChatProvider;
    events: readonly ChatEvent[];
    skipped: number;
    /** Still running in this app; false for a chat saved before a restart or closed since. */
    live: boolean;
    /** The number of the chat's last event the read holds; the window's events after it are newer. */
    seq: number;
  } | null;
}

const PROVIDERS: readonly ChatProvider[] = ['claude', 'codex'];

function field(raw: unknown, name: string): unknown {
  return raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>)[name] : undefined;
}

function chatIdOf(raw: unknown): string {
  const chatId = field(raw, 'chatId');
  if (typeof chatId !== 'string' || chatId === '') throw new Error('No chat was named.');
  return chatId;
}

function providerOf(raw: unknown): ChatProvider {
  const provider = field(raw, 'provider');
  if (!PROVIDERS.includes(provider as ChatProvider)) throw new Error('Unknown chat provider.');
  return provider as ChatProvider;
}

/** Longer than any model name a provider uses. */
const MODEL_NAME_LIMIT = 100;

function modelOf(raw: unknown): string {
  const model = field(raw, 'model');
  if (typeof model !== 'string' || model.trim() === '' || model.length > MODEL_NAME_LIMIT) throw new Error('No model was named.');
  return model;
}

/** The effort a chat start names, or null for the provider's default; one the provider and model do not take throws. */
function startEffortOf(raw: unknown, provider: ChatProvider, model: string | null): ChatEffort | null {
  return readEffort(provider, field(raw, 'effort'), model);
}

/** The effort a change names: a level, or null for the default. The chat itself checks it against its model. */
function changedEffortOf(raw: unknown): ChatEffort | null {
  if (field(raw, 'effort') === undefined) throw new Error('Name an effort, or null for the default.');
  return readLevel(field(raw, 'effort'));
}

const NO_REACH = 'Vault reach cannot be set here.';

function reachOf(raw: unknown, deps: ChatIpcDeps, current: VaultReach | null): VaultReach {
  const reach = deps.reach;
  if (!reach) throw new Error(NO_REACH);
  // A vault the chat already reaches keeps its place while it is not open.
  const kept = (id: string) => (current?.kind === 'chosen' ? current.vaults.find((v) => v.id === id)?.name ?? null : null);
  return chosenReach(field(raw, 'reach'), (id) => reach.openVaultName(id) ?? kept(id));
}

function approvalModeOf(raw: unknown, name: string): ApprovalMode {
  const mode = field(raw, name);
  // savedMode reads anything it does not know as Ask; a request must name a mode exactly.
  if (typeof mode !== 'string' || savedMode(mode, 'ask') !== mode) throw new Error('That is not an approval mode.');
  return mode as ApprovalMode;
}

/** The mode a new chat starts in when its start names none. */
function newChatMode(deps: ChatIpcDeps): ApprovalMode {
  return modeUnderLock(savedChatMode(deps.lastApprovalMode()), deps.fullAutoAllowed());
}

function memoryOffOf(raw: unknown): boolean {
  const value = field(raw, 'memoryOff');
  if (value !== undefined && typeof value !== 'boolean') throw new Error('Say whether to start the chat with memory off.');
  return value === true;
}

function startOptionsOf(raw: unknown, deps: ChatIpcDeps): ChatStartOptions {
  const options: ChatStartOptions = {};
  if (memoryOffOf(raw)) options.memoryOff = true;
  options.approvalMode = field(raw, 'approvalMode') === undefined ? newChatMode(deps) : modeUnderLock(approvalModeOf(raw, 'approvalMode'), deps.fullAutoAllowed());
  if (field(raw, 'reach') !== undefined) options.reach = reachOf(raw, deps, null);
  if (field(raw, 'model') !== undefined && field(raw, 'model') !== null) options.model = modelOf(raw);
  const effort = startEffortOf(raw, providerOf(raw), options.model ?? null);
  if (effort !== null) options.effort = effort;
  if (field(raw, 'context') !== undefined && field(raw, 'context') !== null) options.context = parseChatContext(field(raw, 'context'));
  return options;
}

function flagOf(raw: unknown, name: 'pinned' | 'archived', what: string): boolean | undefined {
  const value = field(raw, name);
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw new Error(`Say whether to ${what} the chat.`);
  return value;
}

function nameOf(raw: unknown, scrub: Scrub | null): string | null | undefined {
  const value = field(raw, 'name');
  if (value === undefined) return undefined;
  if (value !== null && typeof value !== 'string') throw new Error('The chat name is not text.');
  const name = (value ?? '').trim();
  if (name.length > NAME_MAX) throw new Error(`The chat name is longer than ${NAME_MAX} characters.`);
  if (name === '') return null;
  const scrubbed = redactChatEvent({ type: 'user_message', text: name }, scrub);
  return (scrubbed as { text: string }).text.slice(0, NAME_MAX);
}

function marksChangeOf(raw: unknown, scrub: () => Scrub | null): ChatMarksChange {
  const change: { pinned?: boolean; archived?: boolean; name?: string | null } = {};
  const pinned = flagOf(raw, 'pinned', 'pin');
  const archived = flagOf(raw, 'archived', 'archive');
  if (pinned !== undefined) change.pinned = pinned;
  if (archived !== undefined) change.archived = archived;
  if (field(raw, 'name') !== undefined) change.name = nameOf(raw, scrub());
  return change;
}

function queryOf(raw: unknown): string {
  const query = field(raw, 'query');
  if (typeof query !== 'string') throw new Error('Nothing to search for.');
  return query;
}

const NOT_FOUND = CHAT_NOT_FOUND;
/** Longer than any id Conduit gives a message or a hidden part. */
const ID_LIMIT = 100;

function idOf(raw: unknown, name: 'messageId' | 'part' | 'id', missing: string): string {
  const id = field(raw, name);
  if (typeof id !== 'string' || id === '' || id.length > ID_LIMIT) throw new Error(missing);
  return id;
}

const NO_MESSAGE = 'No message was named.';
const messageIdOf = (raw: unknown) => idOf(raw, 'messageId', NO_MESSAGE);
const waitingIdOf = (raw: unknown) => idOf(raw, 'id', NO_MESSAGE);

/** A rewind leaves the sessions open unless the user ticks the box to close them. */
function rewindClosesSessions(raw: unknown): boolean {
  const value = field(raw, 'closeSessions');
  if (value === undefined) return false;
  if (typeof value !== 'boolean') throw new Error('Say whether to close the sessions.');
  return value;
}

function textOf(raw: unknown): string {
  const text = field(raw, 'text');
  if (typeof text !== 'string' || text.trim() === '') throw new Error('The message is empty.');
  return text;
}

/** The words a call brings, with their copy to keep. Asked for before the call waits for anything. */
const wordsOf = (deps: ChatIpcDeps, raw: unknown): TypedWords => deps.host.typed(textOf(raw));

/** A saved chat as the window opens it: one running here holds its streaming text too, up to the event `seq` names. */
async function openedChat(deps: ChatIpcDeps, chatId: string, viewer: string | null): Promise<LatestSavedChat['chat']> {
  const { seq, streaming } = deps.recorder?.unsaved(chatId) ?? { seq: 0, streaming: null };
  // Asked of the store in the same turn, so it reads the saved events up to seq and none after.
  const saved = await deps.saved.read(chatId, viewer);
  return saved && {
    chatId: saved.header.chatId,
    provider: saved.header.provider,
    events: streaming === null ? saved.events : [...saved.events, streaming],
    skipped: saved.skipped,
    live: deps.host.isOpen(saved.header.chatId),
    seq,
  };
}

async function latestSavedChat(deps: ChatIpcDeps): Promise<LatestSavedChat> {
  const viewer = deps.viewerId();
  const { chats, damaged } = await deps.saved.list(viewer);
  const newest = chats[0] ? await openedChat(deps, chats[0].header.chatId, viewer) : null;
  return { status: await deps.saved.status(), damaged, chat: newest };
}

/** Removes a chat of the viewer and what this app holds of it outside its record. */
async function removeSavedChat(deps: ChatIpcDeps, chatId: string, viewer: string | null): Promise<void> {
  await deps.saved.remove(chatId, viewer);
  deps.recorder?.forget(chatId);
  deps.host.queue.forget(chatId);
  deps.removeWorkFolder(chatId);
}

/** The viewer's chats, after removing those the auto-delete setting says are too old. */
export async function listChats(deps: ChatIpcDeps): Promise<ChatListAnswer> {
  const viewer = deps.viewerId();
  const { chats, damaged } = await deps.saved.list(viewer);
  const aging = chats.map((c) => ({ chatId: c.header.chatId, updatedAt: c.updatedAt, pinned: c.marks.pinned }));
  const expired = new Set(expiredChats(aging, deps.now(), deps.autoDeleteDays(), (id) => deps.host.isOpen(id) || deps.host.isContinuing(id)));
  for (const chatId of expired) await removeSavedChat(deps, chatId, viewer);
  const items = chats
    .filter((c) => !expired.has(c.header.chatId))
    .map((c) => ({
      chatId: c.header.chatId,
      provider: c.header.provider,
      title: c.title,
      autoTitled: c.autoTitled,
      createdAt: c.header.createdAt,
      updatedAt: c.updatedAt,
      pinned: c.marks.pinned,
      archived: c.marks.archived,
      live: deps.host.isOpen(c.header.chatId),
      running: deps.host.isRunning(c.header.chatId),
      paused: c.working && !deps.host.isOpen(c.header.chatId),
      failed: c.failed,
      scheduleId: c.scheduleId,
      ranLate: c.ranLate,
    }));
  return { status: await deps.saved.status(), damaged, chats: items };
}

/** Whether to close the chat's sessions as it is put away; they close unless the user keeps them. */
function closeSessionsOf(raw: unknown): boolean {
  const value = field(raw, 'closeSessions');
  if (value === undefined) return true;
  if (typeof value !== 'boolean') throw new Error("Say whether to close the chat's sessions.");
  return value;
}

/** Names, pins or archives a chat of the viewer, as the chat list does; an archived chat is put away. */
export async function markChat(deps: ChatIpcDeps, raw: unknown): Promise<ChatMarks> {
  const chatId = chatIdOf(raw);
  const change = marksChangeOf(raw, deps.scrub);
  const closeSessions = closeSessionsOf(raw);
  const marks = await deps.saved.mark(chatId, deps.viewerId(), change);
  if (!marks) throw new Error(NOT_FOUND);
  // An archived chat is put away: whatever it was doing stops.
  if (change.archived === true && (deps.host.isOpen(chatId) || deps.host.isContinuing(chatId))) deps.host.close(chatId, 'archive');
  if (change.archived === true) await deps.sessions?.end(chatId, closeSessions);
  return marks;
}

async function deleteChat(deps: ChatIpcDeps, raw: unknown): Promise<void> {
  const chatId = chatIdOf(raw);
  const closeSessions = closeSessionsOf(raw);
  const viewer = deps.viewerId();
  if (!(await deps.saved.sees(chatId, viewer))) throw new Error(NOT_FOUND);
  if (deps.host.isOpen(chatId) || deps.host.isContinuing(chatId)) deps.host.close(chatId);
  await deps.sessions?.end(chatId, closeSessions);
  await removeSavedChat(deps, chatId, viewer);
}

/** The viewer's saved chat to open again, for as long as they are the one signed in. */
function viewersChat(deps: ChatIpcDeps, chatId: string): SavedChatSource {
  const viewer = deps.viewerId();
  const still = () => deps.viewerId() === viewer;
  const read = async () => {
    const chat = await savedResume(deps.saved, chatId, viewer);
    if (!still()) throw new Error(NOT_FOUND);
    return chat;
  };
  return { read, still };
}

/**
 * Opens a saved chat of the viewer again on its provider's conversation; what it says next is saved with
 * it. A paused chat carries on with the words the user typed, when any.
 */
export async function continueChat(deps: ChatIpcDeps, chatId: string, words: TypedWords | null): Promise<void> {
  await deps.host.openSaved(chatId, viewersChat(deps, chatId), words && { alone: words });
}

/** As `continueChat`, from the window: the words the user typed take the held messages along, and Continue alone leaves them held. */
async function continueFromWindow(deps: ChatIpcDeps, raw: unknown): Promise<void> {
  const chatId = chatIdOf(raw);
  if (field(raw, 'text') === undefined) return continueChat(deps, chatId, null);
  await deps.host.openSaved(chatId, viewersChat(deps, chatId), { message: wordsOf(deps, raw) });
}

/**
 * Starts a chat as New chat does: the provider, approval mode and vault reach checked the same way,
 * and the mode remembered as the one used last.
 */
export function startChat(deps: ChatIpcDeps, raw: unknown): { chatId: string } {
  const provider = providerOf(raw);
  const options = startOptionsOf(raw, deps);
  const chatId = deps.host.start(provider, options);
  if (options.approvalMode) deps.rememberApprovalMode(options.approvalMode);
  return { chatId };
}

/**
 * A start from outside the chat pane (the phone) on the model and effort set for new chats; the pane
 * names its own, so a model or effort a start already names is kept.
 */
export function withChatDefaults(deps: ChatIpcDeps, raw: Record<string, unknown>): Record<string, unknown> {
  const provider = raw.provider;
  if (!deps.chatDefaults || (provider !== 'claude' && provider !== 'codex')) return raw;
  const { model, effort } = startingChoice(deps.chatDefaults(), provider);
  return {
    ...raw,
    ...(raw.model === undefined && model !== null ? { model } : {}),
    ...(raw.effort === undefined && raw.model === undefined && effort !== null ? { effort } : {}),
  };
}

/** Changes which vaults an open chat can reach, as its "Can reach" picker does. */
export async function setChatReach(deps: ChatIpcDeps, raw: unknown): Promise<void> {
  const chatId = chatIdOf(raw);
  await deps.host.setReach(chatId, reachOf(raw, deps, deps.reach?.of(chatId) ?? null));
}

/** Changes an open chat's approval mode, as its mode pill does; the mode becomes the one used last. Full auto is refused while locked. */
export async function setChatApprovalMode(deps: ChatIpcDeps, raw: unknown): Promise<void> {
  const chatId = chatIdOf(raw);
  const mode = approvalModeOf(raw, 'mode');
  if (mode === 'full_auto' && !deps.fullAutoAllowed()) throw new Error(FULL_AUTO_LOCKED);
  await deps.host.setApprovalMode(chatId, mode);
  deps.rememberApprovalMode(mode);
}

/** Changes an open chat's model, to one its provider lists. */
export async function setChatModel(deps: ChatIpcDeps, raw: unknown): Promise<void> {
  const chatId = chatIdOf(raw);
  await deps.host.setModel(chatId, modelOf(raw));
}

/** Changes an open chat's effort; the chat checks it against its model. */
export async function setChatEffort(deps: ChatIpcDeps, raw: unknown): Promise<void> {
  const chatId = chatIdOf(raw);
  await deps.host.setEffort(chatId, changedEffortOf(raw));
}

/** Sends the user's message to a chat open here. */
export async function sendToChat(deps: ChatIpcDeps, chatId: string, words: TypedWords): Promise<void> {
  await deps.host.send(chatId, words);
}

/** Takes the user's message from the window: it goes out now, or waits while the chat works. */
export async function submitToChat(deps: ChatIpcDeps, raw: unknown): Promise<Submitted> {
  const chatId = chatIdOf(raw);
  return deps.host.submit(chatId, wordsOf(deps, raw));
}

/** As `submitToChat`, for a screen that cannot tell whether the chat is open here: a saved one opens again with the message. */
export async function submitOrContinue(deps: ChatIpcDeps, chatId: string, words: TypedWords): Promise<Submitted> {
  if (deps.host.isOpen(chatId) || deps.host.isContinuing(chatId)) return deps.host.submit(chatId, words);
  return deps.host.openSaved(chatId, viewersChat(deps, chatId), { message: words });
}

/** Runs `act` on the queue once what waits in the chat is read in, in the same step as the last check of the account. Refuses a chat the viewer cannot see; one open here is theirs, saved yet or not. */
async function withQueue<T>(deps: ChatIpcDeps, chatId: string, act: (queue: ChatHost['queue']) => T): Promise<T> {
  const viewer = deps.viewerId();
  if (!deps.host.isOpen(chatId) && !(await deps.saved.sees(chatId, viewer))) throw new Error(NOT_FOUND);
  await deps.host.queue.load(chatId);
  if (deps.viewerId() !== viewer) throw new Error(NOT_FOUND);
  return act(deps.host.queue);
}

/** The messages waiting in a chat. */
export async function waitingInChat(deps: ChatIpcDeps, raw: unknown): Promise<WaitingList> {
  const chatId = chatIdOf(raw);
  return withQueue(deps, chatId, (queue) => queue.list(chatId));
}

/** Takes a waiting message off the list, back into the box. */
export async function takeWaiting(deps: ChatIpcDeps, raw: unknown): Promise<{ text: string }> {
  const chatId = chatIdOf(raw);
  const id = waitingIdOf(raw);
  return withQueue(deps, chatId, (queue) => ({ text: queue.take(chatId, id) }));
}

export async function removeWaiting(deps: ChatIpcDeps, raw: unknown): Promise<void> {
  const chatId = chatIdOf(raw);
  const id = waitingIdOf(raw);
  await withQueue(deps, chatId, (queue) => queue.remove(chatId, id));
}

/** Stops the reply, if one runs, and sends a waiting message, or words just typed, by itself. */
export async function sendNowToChat(deps: ChatIpcDeps, raw: unknown): Promise<Submitted> {
  const chatId = chatIdOf(raw);
  const named = field(raw, 'id') !== undefined;
  if (named && field(raw, 'text') !== undefined) throw new Error('Name a waiting message or write one, not both.');
  const what: SendNow = named ? { id: waitingIdOf(raw) } : { words: wordsOf(deps, raw) };
  if (deps.host.isOpen(chatId)) return deps.host.sendNow(chatId, what);
  return deps.host.openSaved(chatId, viewersChat(deps, chatId), 'id' in what ? { waiting: what.id } : { alone: what.words });
}

/** Stops the reply running in a chat open here; a chat with no reply running is left as it is. */
export async function stopChat(deps: ChatIpcDeps, raw: unknown): Promise<void> {
  await deps.host.interrupt(chatIdOf(raw));
}

/** What rewinding an open chat to before the user's message would change, for the confirm step. */
export async function chatRewindPlan(deps: ChatIpcDeps, raw: unknown): Promise<RewindPlan> {
  const plan = await deps.host.rewindPlan(chatIdOf(raw), messageIdOf(raw));
  if (!plan) throw new Error('That message is not in the chat any more.');
  return plan;
}

/** Rewinds an open chat to before the user's message; its sessions stay open unless asked to close. */
export async function rewindChat(deps: ChatIpcDeps, raw: unknown): Promise<void> {
  const chatId = chatIdOf(raw);
  await deps.host.rewind(chatId, messageIdOf(raw), { closeSessions: rewindClosesSessions(raw) });
}

/** Shows a part of an open chat that a rewind hid, as Switch back does. */
export async function switchBackChat(deps: ChatIpcDeps, raw: unknown): Promise<void> {
  const chatId = chatIdOf(raw);
  await deps.host.switchBack(chatId, idOf(raw, 'part', 'No hidden part was named.'));
}

/** The viewer's chats holding every word of the query, each with the words around the match. */
export async function searchChats(deps: ChatIpcDeps, raw: unknown): Promise<{ chatIds: string[]; snippets: Record<string, string> }> {
  const hits = await deps.search.hits(queryOf(raw), deps.viewerId());
  return {
    chatIds: hits.map((hit) => hit.chatId),
    snippets: Object.fromEntries(hits.flatMap((hit) => (hit.snippet === null ? [] : [[hit.chatId, hit.snippet]]))),
  };
}

export function appChatDeps(): ChatIpcDeps {
  const state = AppState.getInstance();
  const saved = appSavedChats();
  return {
    host: state.chatHost,
    saved,
    recorder: state.chatRecorder,
    viewerId: () => state.authService.getAuthState().user?.id ?? null,
    search: createChatSearch(saved),
    autoDeleteDays: () => autoDeleteDays(readSettings().chat_auto_delete_days),
    scrub: () => openVaultsScrub(state.openVaults),
    removeWorkFolder: (chatId) => removeChatWorkFolder(getDataDir(), chatId),
    now: () => Date.now(),
    sessions: { end: (chatId, close) => state.endChatSessions(chatId, close) },
    reach: {
      openVaultName: (vaultId) => {
        const open = state.openVaults.get(vaultId);
        return open === null ? null : vaultNameOf(open);
      },
      of: (chatId) => chatReaches.of(chatId),
    },
    lastApprovalMode: () => readSettings().chat_approval_mode,
    rememberApprovalMode: (mode) => writeSettings({ ...readSettings(), chat_approval_mode: mode }),
    fullAutoAllowed,
    chatDefaults: () => readSettings().chat_defaults,
    sentFromHere: (chatId) => outsideWindowReplies.sentFromHere(chatId),
    listChanged: chatListChanged,
  };
}

/** Runs what the user did to a chat from the chat pane, noting first that the reply that follows is theirs to hear about. */
async function fromHere<T>(deps: ChatIpcDeps, raw: unknown, act: () => Promise<T>): Promise<T> {
  const takeBack = deps.sentFromHere?.(chatIdOf(raw));
  try {
    const result = await act();
    if ((result as Partial<Submitted> | undefined)?.outcome === 'stopped') takeBack?.();
    return result;
  } catch (err) {
    takeBack?.();
    throw err;
  }
}

export function registerChatHandlers(deps: ChatIpcDeps = appChatDeps(), ipc: IpcRegistrar = ipcMain): void {
  ipc.handle('chat_start', async (_e, raw) => startChat(deps, raw));
  ipc.handle('chat_set_reach', async (_e, raw) => setChatReach(deps, raw));
  ipc.handle('chat_set_approval_mode', async (_e, raw) => setChatApprovalMode(deps, raw));
  ipc.handle('chat_approval_mode_last', async () => ({ mode: newChatMode(deps) }));
  ipc.handle('chat_set_model', async (_e, raw) => setChatModel(deps, raw));
  ipc.handle('chat_set_effort', async (_e, raw) => setChatEffort(deps, raw));
  ipc.handle('chat_send', async (_e, raw) => fromHere(deps, raw, () => submitToChat(deps, raw)));
  ipc.handle('chat_send_now', async (_e, raw) => fromHere(deps, raw, () => sendNowToChat(deps, raw)));
  ipc.handle('chat_queue_list', async (_e, raw) => waitingInChat(deps, raw));
  ipc.handle('chat_queue_take', async (_e, raw) => takeWaiting(deps, raw));
  ipc.handle('chat_queue_remove', async (_e, raw) => removeWaiting(deps, raw));
  ipc.handle('chat_interrupt', async (_e, raw) => stopChat(deps, raw));
  ipc.handle('chat_continue', async (_e, raw) => fromHere(deps, raw, () => continueFromWindow(deps, raw)));
  ipc.handle('chat_rewind_plan', async (_e, raw) => chatRewindPlan(deps, raw));
  ipc.handle('chat_rewind', async (_e, raw) => rewindChat(deps, raw));
  ipc.handle('chat_switch_back', async (_e, raw) => switchBackChat(deps, raw));
  ipc.handle('chat_close', async (_e, raw) => {
    const chatId = chatIdOf(raw);
    deps.host.close(chatId);
    // The window takes the words of a chat that never began back into its box.
    if (!deps.host.begun(chatId)) deps.host.queue.forget(chatId);
  });
  ipc.handle('chat_saved_latest', async () => latestSavedChat(deps));
  ipc.handle('chat_saved_start_over', async () => {
    await deps.saved.startOver();
  });
  ipc.handle('chat_list', async () => listChats(deps));
  ipc.handle('chat_saved_read', async (_e, raw) => ({ chat: await openedChat(deps, chatIdOf(raw), deps.viewerId()) }));
  ipc.handle('chat_mark', async (_e, raw) => {
    const marks = await markChat(deps, raw);
    deps.listChanged?.();
    return marks;
  });
  ipc.handle('chat_delete', async (_e, raw) => deleteChat(deps, raw));
  ipc.handle('chat_search', async (_e, raw) => searchChats(deps, raw));
  ipc.handle('chat_screenshots_count', async () => ({ count: await deps.saved.screenshotCount(deps.viewerId()) }));
  ipc.handle('chat_screenshots_delete', async () => ({ deleted: await deps.saved.deleteScreenshots(deps.viewerId()) }));
}
