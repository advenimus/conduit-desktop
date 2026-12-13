/** connection_open_entry: opens a session of an asset of the vault the request names, with that vault's login. */

import type { AppState } from '../../services/state.js';
import type { SshAuth } from '../../services/ssh/client.js';
import { resolveSshAuth, resolveSshAuthSystem } from '../../services/ssh/resolve-auth.js';
import { GatewayConfigError, gatewayIdOf } from '../../services/rdp/gateway-config.js';
import { describeGateway } from '../../services/rdp/gateway-connect.js';
import { rdpLog } from '../../services/rdp/rdp-log.js';
import { agentOpener, type SessionOrigin } from '../../services/session-record.js';
import type { ConduitVault } from '../../services/vault/vault.js';
import { errorResponse, successResponse, type IpcResponse } from '../ipc-response.js';
import { openRdpSession, openSshSession, openVncSession, buildRdpEngineConfigFromEntry } from '../open-session.js';
import { openSessionsForEntry, sessionClaims, sessionInUseResponse } from '../agent-sessions.js';
import { sessionTakenOverResponse } from '../taken-over.js';
import { anotherChatResponse, otherOwner } from '../chat-sessions.js';
import { currentChat } from '../../services/request-caller.js';
import type { AgentIdentity } from '../session-claims.js';
import type { RequestVault } from '../request-vault.js';
import { sessionVaultField } from '../session-vault.js';
import { vaultField } from './vault-reach.js';
import { agentIdentityCheck, type TrustAsker } from '../server-trust-question.js';
import type { IdentityCheck } from '../../services/host-trust/host-trust.js';

type Entry = ReturnType<ConduitVault['getEntry']>;

interface Opening {
  readonly state: AppState;
  readonly vault: ConduitVault;
  readonly entry: Entry & { host: string };
  readonly origin: SessionOrigin;
  readonly sshAuthMethod: string | null;
  readonly named: { vault?: { id: string; name: string } };
  readonly checkIdentity: IdentityCheck;
}

const OPENED_TYPES = new Set(['ssh', 'rdp', 'vnc']);

export async function openEntrySession(
  payload: Record<string, unknown>,
  state: AppState,
  agent: AgentIdentity | null,
  reached: RequestVault<ConduitVault>,
  asker: TrustAsker,
): Promise<IpcResponse> {
  const { entry_id, ssh_auth_method } = payload as { entry_id: string; ssh_auth_method?: string | null };
  const vault = reached.unlocked();
  if (!vault) return reached.locked('Vault is locked. Unlock it in the Conduit app first.');

  let entry: Entry;
  try {
    entry = vault.getEntry(entry_id);
  } catch {
    return errorResponse('NOT_FOUND', `Entry not found: ${entry_id}`);
  }
  if (!OPENED_TYPES.has(entry.entry_type)) {
    return errorResponse(
      'INVALID_TYPE',
      `Entry "${entry.name}" is a ${entry.entry_type} entry. connection_open_entry only opens ssh, rdp, or vnc connections.`,
    );
  }
  if (!entry.host) return errorResponse('INVALID_ENTRY', `Entry "${entry.name}" has no host configured.`);

  // A second RDP or VNC login to the same machine shares or takes over the screen, so an agent
  // gets the entry's open session when it is free (or its own) instead of a new one, and waits
  // while another chat has it.
  if (agent && (entry.entry_type === 'rdp' || entry.entry_type === 'vnc')) {
    const reuse = reusedSession(state, agent, entry);
    if (reuse) return reuse;
  }

  const opening: Opening = {
    state,
    vault,
    entry: entry as Entry & { host: string },
    origin: { vault: reached.ref(), entryId: entry_id, openedBy: agentOpener(agent) },
    sshAuthMethod: ssh_auth_method ?? (entry.config?.ssh_auth_method as string | undefined) ?? null,
    named: vaultField(reached),
    checkIdentity: agentIdentityCheck(state, reached, asker, { tool: 'connection_open_entry', target: entry.name }),
  };
  if (entry.entry_type === 'ssh') return openSsh(opening);
  if (entry.entry_type === 'rdp') return openRdp(opening);
  return openVnc(opening);
}

/** The entry's open session, reported with the vault and entry it was itself opened from. */
function reusedSession(state: AppState, agent: AgentIdentity, entry: Entry): IpcResponse | null {
  const existing = openSessionsForEntry(state, entry);
  const takenOver = existing.find((id) => state.sessionDrivers.isTakenOver(id));
  if (takenOver) return sessionTakenOverResponse(state, takenOver) as IpcResponse;
  const caller = currentChat();
  for (const id of existing) {
    const record = state.mcpConnections.get(id);
    const owner = otherOwner(record, caller);
    if (owner && record) return anotherChatResponse(owner, record) as IpcResponse;
  }
  const claims = sessionClaims(state);
  const holder = existing.map((id) => claims.holder(id)).find((h) => h && h.id !== agent.id);
  if (holder) return sessionInUseResponse(holder, entry.entry_type) as IpcResponse;
  const reuse = existing[0];
  if (!reuse) return null;
  const dims = entry.entry_type === 'rdp' ? state.rdpManager.get(reuse)?.getDimensions() : state.vncManager.get(reuse)?.getDimensions();
  const registered = state.mcpConnections.get(reuse);
  return successResponse({
    session_id: reuse,
    connection_type: entry.entry_type,
    host: registered?.host ?? entry.host,
    port: registered?.port ?? entry.port ?? (entry.entry_type === 'rdp' ? 3389 : 5900),
    status: 'connected',
    ...(dims ? { width: dims.width, height: dims.height } : {}),
    entry_id: registered ? registered.origin.entryId : entry.id,
    name: registered?.name ?? entry.name,
    ...(registered ? sessionVaultField(state, registered.origin.vault) : {}),
    reused: true,
  });
}

function opened(o: Opening, result: object): IpcResponse {
  return successResponse({ ...result, entry_id: o.entry.id, name: o.entry.name, ...o.named });
}

async function openSsh(o: Opening): Promise<IpcResponse> {
  const { vault, entry } = o;
  try {
    let auth: SshAuth;
    if (entry.credential_id) {
      // The full credential, so its own ssh_auth_method preference is honored.
      let cred: ReturnType<ConduitVault['getCredential']>;
      try {
        cred = vault.getCredential(entry.credential_id);
      } catch {
        return errorResponse('CREDENTIAL_NOT_FOUND', `Credential not found: ${entry.credential_id}`);
      }
      auth = resolveSshAuth(cred, o.sshAuthMethod);
    } else {
      const resolved = vault.resolveCredential(entry.id);
      auth = resolved && (resolved.username || resolved.password || resolved.private_key)
        ? resolveSshAuth({ username: resolved.username, password: resolved.password, private_key: resolved.private_key }, o.sshAuthMethod)
        : resolveSshAuthSystem();
    }
    const result = await openSshSession(o.state, { host: entry.host, port: entry.port ?? 22, auth, name: entry.name, origin: o.origin, checkIdentity: o.checkIdentity });
    return opened(o, result);
  } catch (e) {
    return errorResponse('SSH_ERROR', String(e));
  }
}

async function openRdp(o: Opening): Promise<IpcResponse> {
  const { vault, entry } = o;
  const entryConfig = entry.config ?? {};
  try {
    // Mirrors the renderer's open-from-entry: ?? keeps an explicitly empty stored value.
    const resolved = vault.resolveCredential(entry.id);
    const config = buildRdpEngineConfigFromEntry({
      host: entry.host,
      port: entry.port ?? 3389,
      username: resolved?.username ?? entry.username ?? '',
      password: resolved?.password ?? '',
      domain: resolved?.domain ?? entry.domain ?? undefined,
      entryConfig,
      gatewayVault: vault,
    });
    rdpLog(`[RDP] connection_open_entry ${config.gateway ? describeGateway(config.gateway) : 'gateway=none'}`);
    const result = await openRdpSession(o.state, { config, name: entry.name, origin: o.origin, gatewayId: gatewayIdOf(entryConfig), checkIdentity: o.checkIdentity });
    return opened(o, result);
  } catch (e) {
    if (e instanceof GatewayConfigError) {
      rdpLog(`[RDP] Gateway setup failed: ${e.message}`);
      return errorResponse('RDP_ERROR', e.message);
    }
    return errorResponse('RDP_ERROR', String(e));
  }
}

async function openVnc(o: Opening): Promise<IpcResponse> {
  const { vault, entry } = o;
  try {
    const resolved = vault.resolveCredential(entry.id);
    const result = await openVncSession(o.state, {
      host: entry.host,
      port: entry.port ?? 5900,
      password: resolved?.password ?? undefined,
      username: resolved?.username ?? undefined,
      name: entry.name,
      origin: o.origin,
    });
    return opened(o, result);
  } catch (e) {
    return errorResponse('VNC_ERROR', String(e));
  }
}
