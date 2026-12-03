/**
 * A chat's vault reach, held in the main process where the vault of every request is chosen: a
 * request from a chat limited to chosen vaults sees only those vaults open. A vault outside its
 * reach, or a session opened from one, is refused; lists and searches read only the vaults in its
 * reach and name the open vaults they left out.
 */

import type { OpenVault, OpenVaultKind } from '../services/open-vaults.js';
import type { SessionVault } from '../services/session-record.js';
import { reachesVault, type VaultReach } from '../services/chats/vault-reach.js';
import { errorResponse, type IpcResponse } from './ipc-response.js';
import { requestTarget } from './request-detail.js';
import { optionOf, vaultNameOf, type RequestVault, type RequestVaultState, type VaultResolution } from './request-vault.js';
import { chooseVaultOf, namesVault } from './session-vault.js';
import { listedVaults } from './vault-choice.js';
import { vaultUseOf } from './vault-requests.js';

export const OUT_OF_REACH_CODE = 'VAULT_OUT_OF_REACH';
export const OUTSIDE_REACH_REASON = 'outside_chat_reach';

const ADD_IT = 'Ask the user to add the vault to this chat in Conduit, from the Can reach chips in the chat header.';

interface ReachRequest {
  readonly type: string;
  readonly payload?: Record<string, unknown>;
}

/** The registry as the chat sees it: only the vaults in its reach are open. */
function stateInReach(state: RequestVaultState, reach: VaultReach): RequestVaultState {
  const within = (open: OpenVault<unknown>) => reachesVault(reach, open.id);
  return {
    openVaults: {
      list: (kind?: OpenVaultKind) => state.openVaults.list(kind).filter(within),
      get: (id) => {
        const open = state.openVaults.get(id);
        return open !== null && within(open) ? open : null;
      },
    },
    appSync: state.appSync,
    mcpConnections: state.mcpConnections,
  };
}

function refused(message: string): VaultResolution<never> {
  return { kind: 'refused', response: errorResponse(OUT_OF_REACH_CODE, message) };
}

function namedOutside(requested: string, state: RequestVaultState, within: RequestVaultState): OpenVault<unknown> | null {
  const named = (open: OpenVault<unknown>) => open.id === requested || vaultNameOf(open) === requested;
  if (within.openVaults.list().some(named)) return null;
  return state.openVaults.list().find(named) ?? null;
}

function outsideRefusal(request: ReachRequest, state: RequestVaultState, within: RequestVaultState): VaultResolution<never> | null {
  const requested = request.payload?.vault;
  if (namesVault(requested) && typeof requested === 'string') {
    const outside = namedOutside(requested.trim(), state, within);
    if (outside !== null) {
      const own = within.openVaults.list().map(optionOf);
      const reachable = own.length === 0 ? 'none is open' : listedVaults(own);
      return refused(`This chat cannot reach the vault "${vaultNameOf(outside)}". Vaults it can reach: ${reachable}. ${ADD_IT}`);
    }
  }
  const target = requestTarget(request.type, request.payload ?? {});
  if (target?.kind !== 'session') return null;
  const opened = state.mcpConnections.get(target.id)?.origin.vault ?? null;
  const open = opened === null ? null : state.openVaults.get(opened.vaultId);
  // A session of no vault, or of a vault not open now, is left to the usual choice.
  if (open === null || within.openVaults.get(open.id) !== null) return null;
  return refused(`Session ${target.id} was opened from the vault "${vaultNameOf(open)}", which this chat cannot reach. ${ADD_IT}`);
}

function noneOpenResponse(reach: Extract<VaultReach, { kind: 'chosen' }>): IpcResponse {
  const names = reach.vaults.map((v) => `"${v.name}"`).join(', ');
  return errorResponse(
    OUT_OF_REACH_CODE,
    `None of the vaults this chat can reach is open: ${names}. Ask the user to open one, or to add an open vault to this chat from the Can reach chips in the chat header.`,
  );
}

function limitedTo<V>(
  vault: RequestVault<V>,
  request: ReachRequest,
  state: RequestVaultState,
  within: RequestVaultState,
  reach: Extract<VaultReach, { kind: 'chosen' }>,
): RequestVault<V> {
  const lists = vaultUseOf(request) === 'every';
  const outside = () =>
    state.openVaults.list().filter((o) => within.openVaults.get(o.id) === null).map((o) => ({ id: o.id, name: vaultNameOf(o), reason: OUTSIDE_REACH_REASON }));
  return {
    ...vault,
    skipped: lists ? () => [...vault.skipped(), ...outside()] : vault.skipped,
    locked: (message) => (within.openVaults.list().length === 0 ? noneOpenResponse(reach) : vault.locked(message)),
    sessionInReach: (ref: SessionVault | null) => ref === null || reachesVault(reach, ref.vaultId),
  };
}

/** Which vault a request reaches, for a chat with the reach given; null: not a chat's request. */
export function chooseVaultInReach<V>(request: ReachRequest, state: RequestVaultState, reach: VaultReach | null): VaultResolution<V> {
  if (reach === null || reach.kind === 'all') return chooseVaultOf(request, state);
  const within = stateInReach(state, reach);
  const outside = outsideRefusal(request, state, within);
  if (outside !== null) return outside;
  const resolution = chooseVaultOf<V>(request, within);
  if (resolution.kind === 'refused') return resolution;
  return { kind: 'reached', vault: limitedTo(resolution.vault, request, state, within, reach) };
}
