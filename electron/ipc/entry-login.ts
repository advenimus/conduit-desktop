/**
 * Using an entry's login from the window's screens. The window learns who signs in; the main
 * process reads the password from the vault and copies or types it itself, so the window never
 * receives the password or key.
 */

import { ipcMain } from 'electron';
import { secretClipboard } from '../services/secret-clipboard.js';
import { AppState } from '../services/state.js';
import type { ConduitVault } from '../services/vault/vault.js';
import { ENTRY_TIER_LOCKED_MESSAGE, isEntryTierLockedIn } from '../services/tier-lock.js';
import { loginForWindow, sessionLogin, type SessionLogin } from '../services/session-login.js';
import { loginSteps, type LoginFields } from '../services/autotype/login-steps.js';
import { typingInto, type TypingTarget } from './type-into.js';
import { vaultFor, type TargetVault } from './named-vault.js';
import { handleUserInput } from './user-input.js';

type Named<T> = T & { vaultId?: unknown };

/** The named vault holding the entry, refused when the plan has locked the entry. */
export function unlockedEntryVault(state: AppState, args: Named<{ id: string }>): TargetVault<ConduitVault> {
  const target = vaultFor<ConduitVault>(state, args);
  if (isEntryTierLockedIn(state, target, args.id)) throw new Error(ENTRY_TIER_LOCKED_MESSAGE);
  return target;
}

function entryLogin(state: AppState, args: Named<{ id: string }>): SessionLogin {
  return sessionLogin(unlockedEntryVault(state, args).vault, { entryId: args.id }, {});
}

export function registerEntryLoginHandlers(): void {
  const state = () => AppState.getInstance();

  ipcMain.handle('entry_resolve_credential', async (_e, args: Named<{ id: string }>) => {
    return loginForWindow(unlockedEntryVault(state(), args).vault.resolveCredential(args.id));
  });

  /** Copies the entry's password here, so it never passes through the window. True when there was one. */
  ipcMain.handle('entry_copy_password', async (_e, args: Named<{ id: string }>) => {
    const { password } = entryLogin(state(), args);
    if (password === undefined) return false;
    await secretClipboard().copy(password);
    return true;
  });

  /** Types the entry's login into a session (watch-only rule applies) or, with none named, into the focused app. */
  handleUserInput('entry_type_login', async (_e, args: Named<{ id: string; fields: LoginFields } & TypingTarget>) => {
    const type = typingInto(args);
    await type(state(), loginSteps(entryLogin(state(), args), args.fields));
  });
}
