/**
 * Using an entry's login from the window's screens. The window learns who signs in; the main
 * process reads the password from the vault and copies or types it itself, so for SSH and RDP
 * entries the window never receives the password or key.
 */

import { clipboard, ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import type { ConduitVault } from '../services/vault/vault.js';
import { ENTRY_TIER_LOCKED_MESSAGE, isEntryTierLockedIn } from '../services/tier-lock.js';
import { loginForWindow, sessionLogin, type SessionLogin } from '../services/session-login.js';
import { loginSteps, type LoginFields, type LoginStep } from '../services/autotype/login-steps.js';
import { globalSendTab, globalTypeText } from '../services/autotype/global-type.js';
import { vaultFor, type TargetVault } from './named-vault.js';
import { handleUserInput } from './user-input.js';

type Named<T> = T & { vaultId?: unknown };

const INTER_STEP_DELAY_MS = 100;
const RDP_KEY_DELAY_MS = 20;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The named vault holding the entry, refused when the plan has locked the entry. */
function unlockedEntryVault(state: AppState, args: Named<{ id: string }>): TargetVault<ConduitVault> {
  const target = vaultFor<ConduitVault>(state, args);
  if (isEntryTierLockedIn(state, target, args.id)) throw new Error(ENTRY_TIER_LOCKED_MESSAGE);
  return target;
}

function entryLogin(state: AppState, args: Named<{ id: string }>): SessionLogin {
  return sessionLogin(unlockedEntryVault(state, args).vault, { entryId: args.id }, {});
}

type Typist = (state: AppState, sessionId: string, step: LoginStep) => Promise<void> | void;

const TERMINAL: Typist = (state, id, step) => {
  state.terminalManager.write(id, 'text' in step ? new TextEncoder().encode(step.text) : new Uint8Array([0x09]));
};

const TYPISTS: Readonly<Record<string, Typist>> = {
  ssh: TERMINAL,
  local_shell: TERMINAL,
  rdp: async (state, id, step) => {
    const session = state.rdpManager.get(id);
    if (!session || !session.isConnected()) throw new Error('RDP session not connected');
    if ('text' in step) await session.typeText(step.text, RDP_KEY_DELAY_MS);
    else session.sendKey('Tab', []);
  },
  vnc: (state, id, step) => {
    const session = state.vncManager.get(id);
    if (!session) throw new Error(`VNC session not found: ${id}`);
    if ('text' in step) session.type(step.text);
    else session.sendKey('Tab', []);
  },
  web: async (state, id, step) => {
    if ('text' in step) await state.webManager.typeText(id, step.text);
    else state.webManager.sendKey(id, 'Tab', [], 'press');
  },
};

const GLOBAL: (step: LoginStep) => Promise<void> = (step) => ('text' in step ? globalTypeText(step.text) : globalSendTab());

export function registerEntryLoginHandlers(): void {
  const state = () => AppState.getInstance();

  ipcMain.handle('entry_resolve_credential', async (_e, args: Named<{ id: string }>) => {
    const { vault } = unlockedEntryVault(state(), args);
    return loginForWindow(vault.getEntryMeta(args.id).entry_type, vault.resolveCredential(args.id));
  });

  /** Copies the entry's password here, so it never passes through the window. True when there was one. */
  ipcMain.handle('entry_copy_password', async (_e, args: Named<{ id: string }>) => {
    const { password } = entryLogin(state(), args);
    if (password === undefined) return false;
    clipboard.writeText(password);
    return true;
  });

  /** Types the entry's login into a session (watch-only rule applies) or, with none named, into the focused app. */
  handleUserInput('entry_type_login', async (_e, args: Named<{ id: string; fields: LoginFields; sessionId?: string; sessionType?: string }>) => {
    const sessionId = typeof args.sessionId === 'string' ? args.sessionId : null;
    const typist = sessionId === null ? null : TYPISTS[String(args.sessionType)];
    if (sessionId !== null && typist === undefined) throw new Error('This session does not take typing.');
    const steps = loginSteps(entryLogin(state(), args), args.fields);
    for (const [i, step] of steps.entries()) {
      if (i > 0) await delay(INTER_STEP_DELAY_MS);
      if (typist) await typist(state(), sessionId!, step);
      else await GLOBAL(step);
    }
  });
}
