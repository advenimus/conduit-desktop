/**
 * The approval rules of each chat: its mode, and the "This asset in this chat" answers given in it.
 * Kept per chat id, not per provider process, so the tool callback and the main process's own check
 * read the same rules. Changes are recorded in the chat's events, so a saved chat holds them.
 *
 * "This asset in this chat" allows that kind of action on that asset, in that vault, for the rest of
 * the chat: allowing Act covers Act and Look on the asset; allowing Look covers Look only. It never
 * covers an always-ask action.
 */

import { decideToolCall, savedMode, type ApprovalMode, type ToolCallOutcome } from '../ai/approval-mode.js';
import { FULL_AUTO_LOCKED, modeUnderLock } from '../ai/full-auto-lock.js';
import type { ToolClass } from '../ai/tool-classes.js';
import type { ChatEvent } from './chat-events.js';

/** The mode a chat starts in before any chat ever picked one. */
export const CHAT_MODE_START: ApprovalMode = 'ask_for_changes';

/** The mode a new chat starts in: the one used last, saved in the settings. */
export function savedChatMode(raw: unknown): ApprovalMode {
  return savedMode(raw, CHAT_MODE_START);
}

export interface AssetPass {
  readonly vaultId: string;
  /** The asset, as `assetKey` names it. */
  readonly assetId: string;
  readonly toolClass: 'look' | 'act';
}

/** One call in a chat, as the rules see it. */
export interface ChatCall {
  readonly toolClass: ToolClass;
  readonly vaultId: string;
  /** The asset the call acts on, as `assetKey` names it; null when it names none. */
  readonly assetId: string | null;
}

/** An asset by the entry it is, or by its session when the session was opened to no saved entry. */
export function assetKey(target: { readonly entryId: string } | { readonly sessionId: string }): string {
  return 'entryId' in target ? `entry:${target.entryId}` : `session:${target.sessionId}`;
}

const REACH: Readonly<Record<AssetPass['toolClass'], readonly ToolClass[]>> = {
  look: ['look'],
  act: ['look', 'act'],
};

function passCovers(pass: AssetPass, call: ChatCall): boolean {
  return pass.vaultId === call.vaultId && pass.assetId === call.assetId && REACH[pass.toolClass].includes(call.toolClass);
}

const PASS_CLASSES: readonly unknown[] = ['look', 'act'];

function savedPass(event: Extract<ChatEvent, { type: 'asset_allowed' }>): AssetPass | null {
  const { vault_id: vaultId, asset_id: assetId, tool_class: toolClass } = event;
  if (typeof vaultId !== 'string' || vaultId === '' || typeof assetId !== 'string' || assetId === '') return null;
  return PASS_CLASSES.includes(toolClass) ? { vaultId, assetId, toolClass } : null;
}

/** The mode and the allowed assets a saved chat recorded; mode null for a chat saved before chats had modes. */
export function savedRules(events: readonly ChatEvent[]): { mode: ApprovalMode | null; passes: AssetPass[] } {
  let mode: ApprovalMode | null = null;
  const passes: AssetPass[] = [];
  for (const event of events) {
    if (event.type === 'approval_mode') mode = savedMode(event.mode, 'ask');
    if (event.type !== 'asset_allowed') continue;
    const pass = savedPass(event);
    if (pass) passes.push(pass);
  }
  return { mode, passes };
}

interface ChatRules {
  mode: ApprovalMode;
  readonly passes: AssetPass[];
  readonly record: (event: ChatEvent) => void;
}

const NOT_OPEN = 'This chat is not open.';

export class ChatApprovals {
  private readonly chats = new Map<string, ChatRules>();

  /** `fullAutoAllowed`: whether the user allowed Full auto in Settings; locked until something says so. */
  constructor(private fullAutoAllowed: () => boolean = () => false) {}

  /** The checked settings say from now on whether Full auto is allowed. */
  followFullAutoSetting(allowed: () => boolean): void {
    this.fullAutoAllowed = allowed;
  }

  /** `passes`: the answers a saved chat recorded, when it carries on. */
  begin(chatId: string, wanted: ApprovalMode, record: (event: ChatEvent) => void, passes: readonly AssetPass[] = []): void {
    const mode = modeUnderLock(wanted, this.fullAutoAllowed());
    this.chats.set(chatId, { mode, passes: [...passes], record });
    record({ type: 'approval_mode', mode });
  }

  /** The chat's mode; Ask, the mode that asks most, for a chat not open here. */
  modeOf(chatId: string): ApprovalMode {
    return modeUnderLock(this.chats.get(chatId)?.mode ?? 'ask', this.fullAutoAllowed());
  }

  /** Questions already waiting stay waiting: a new mode decides only the calls after it. */
  setMode(chatId: string, mode: ApprovalMode): void {
    const chat = this.open(chatId);
    if (mode === 'full_auto' && !this.fullAutoAllowed()) throw new Error(FULL_AUTO_LOCKED);
    if (chat.mode === mode) return;
    chat.mode = mode;
    chat.record({ type: 'approval_mode', mode });
  }

  /** The user locked Full auto: every chat open in it asks for changes from now on, also once it is allowed again. */
  leaveFullAuto(): void {
    for (const chatId of this.chats.keys()) if (this.chats.get(chatId)?.mode === 'full_auto') this.setMode(chatId, 'ask_for_changes');
  }

  allowAsset(chatId: string, pass: AssetPass): void {
    const chat = this.open(chatId);
    chat.passes.push({ vaultId: pass.vaultId, assetId: pass.assetId, toolClass: pass.toolClass });
    chat.record({ type: 'asset_allowed', vault_id: pass.vaultId, asset_id: pass.assetId, tool_class: pass.toolClass });
  }

  /** Whether a question about this call offers "This asset in this chat". */
  offersAsset(call: ChatCall): boolean {
    return call.assetId !== null && call.toolClass !== 'always-ask';
  }

  /** An earlier "This asset in this chat" answer covers the call. Never decides an always-ask action. */
  coveredByAsset(chatId: string, call: ChatCall): boolean {
    return !!this.chats.get(chatId)?.passes.some((pass) => passCovers(pass, call));
  }

  decide(chatId: string, call: ChatCall): ToolCallOutcome {
    return decideToolCall({ mode: this.modeOf(chatId), toolClass: call.toolClass, vaultOpen: true, covered: this.coveredByAsset(chatId, call) });
  }

  end(chatId: string): void {
    this.chats.delete(chatId);
  }

  private open(chatId: string): ChatRules {
    const chat = this.chats.get(chatId);
    if (!chat) throw new Error(NOT_OPEN);
    return chat;
  }
}

export const chatApprovals = new ChatApprovals();
