/**
 * The vault a request on an open session reaches: the vault the session was opened from, read
 * from the session record in the main process, never from what the caller says. A `vault` the
 * caller names must be that vault, except on a typing request with secret refs, where it names the
 * vault the refs come from (the secret typing rule then asks before typing them off their asset).
 */

import type { OpenVault } from '../services/open-vaults.js';
import type { SessionVault } from '../services/session-record.js';
import { errorResponse } from './ipc-response.js';
import { requestTarget } from './request-detail.js';
import {
  chooseRequestVault,
  optionOf,
  resolveChoice,
  resolveVault,
  vaultNameOf,
  wrongVaultResponse,
  type RequestVaultState,
  type VaultLabel,
  type VaultResolution,
} from './request-vault.js';
import { secretUseOf } from './typed-secrets.js';
import { chooseOpenVault, chooseVault } from './vault-choice.js';
import { vaultUseOf } from './vault-requests.js';

interface LabelState {
  readonly openVaults: { get(id: string): OpenVault<unknown> | null };
}

interface SessionRequest {
  readonly type: string;
  readonly payload?: Record<string, unknown>;
}

/** The open vault a session was recorded against; null when it has none or that vault is not open. */
export function openVaultOfSession(state: LabelState, ref: SessionVault | null): OpenVault<unknown> | null {
  if (ref === null) return null;
  const open = state.openVaults.get(ref.vaultId);
  return open !== null && open.kind === ref.kind ? open : null;
}

/** `{ vault: { id, name } }` for a session of an open vault; nothing for a session of none. */
export function sessionVaultField(state: LabelState, ref: SessionVault | null): { vault?: VaultLabel } {
  const open = openVaultOfSession(state, ref);
  return open === null ? {} : { vault: { id: open.id, name: vaultNameOf(open) } };
}

/** The caller named a vault (an empty name names none). */
export function namesVault(value: unknown): boolean {
  return value !== undefined && value !== null && !(typeof value === 'string' && value.trim() === '');
}

/** Which vault any request reaches: the vault it names, every open vault, or for a session request the session's own vault. */
export function chooseVaultOf<V>(request: SessionRequest, state: RequestVaultState): VaultResolution<V> {
  if (vaultUseOf(request) !== null) return chooseRequestVault(request, state);
  const target = requestTarget(request.type, request.payload ?? {});
  if (target?.kind !== 'session') return chooseRequestVault(request, state);
  return chooseSessionVault(request, state, target.id);
}

function chooseSessionVault<V>(request: SessionRequest, state: RequestVaultState, sessionId: string): VaultResolution<V> {
  const requested = request.payload?.vault;
  const typesSecrets = secretUseOf(request) !== null;
  const own = state.mcpConnections.get(sessionId)?.origin.vault ?? null;
  // A session of no vault (a local shell, a server typed in by hand) takes a vault only for the secrets it types.
  if (own === null) return resolveVault(requested, typesSecrets ? 'one' : 'optional', state);

  const open = openVaultOfSession(state, own);
  if (open === null) {
    return {
      kind: 'refused',
      response: errorResponse('VAULT_NOT_OPEN', `Session ${sessionId} was opened from a vault that is not open now. Ask the user to open that vault in Conduit.`),
    };
  }
  const mine = chooseOpenVault(optionOf(open));
  if (mine.kind === 'refused' || !namesVault(requested)) return resolveChoice(mine, state);

  const choice = chooseVault(requested, 'one', state.openVaults.list().map(optionOf));
  if (choice.kind !== 'named' || choice.id === open.id || typesSecrets) return resolveChoice(choice, state);
  return { kind: 'refused', response: wrongVaultResponse(state, sessionId, own, vaultNameOf(state.openVaults.get(choice.id) as OpenVault<unknown>)) };
}
