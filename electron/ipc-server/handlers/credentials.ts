/** Credential lists, reads and writes, each in the vault the request reaches; every result says which vault. */

import type { AppState } from '../../services/state.js';
import { mustStillBeWanted } from '../../services/request-caller.js';
import type { ConduitVault } from '../../services/vault/vault.js';
import { credentialGetResponse } from '../credential-reveal.js';
import { notifyRendererEntryChanged } from '../entry-helpers.js';
import { errorResponse, successResponse, type IpcResponse } from '../ipc-response.js';
import type { RequestVault } from '../request-vault.js';
import type { AgentIdentity } from '../session-claims.js';
import { vaultFailure } from '../vault-guard.js';
import { isResponse, listedVaults, oneVault, vaultField } from './vault-reach.js';

export const CREDENTIAL_REQUEST_TYPES = new Set(['CredentialList', 'CredentialGet', 'CredentialCreate', 'CredentialDelete', 'SshKeyGenerate']);

type Reached = RequestVault<ConduitVault>;
type Payload = Record<string, unknown>;

function list(reached: Reached): IpcResponse {
  const listed = listedVaults(reached);
  if ('type' in listed) return listed;
  try {
    const credentials = listed.vaults.flatMap(({ vault, label }) => vault.listCredentials().map((c) => ({
      id: c.id,
      name: c.name,
      username: c.username,
      has_password: true,
      has_private_key: false,
      domain: c.domain,
      tags: c.tags,
      credential_type: c.credential_type ?? null,
      created_at: c.created_at,
      updated_at: c.created_at,
      ...(label === null ? {} : { vault: label }),
    })));
    return successResponse({ credentials, skipped_vaults: listed.skipped });
  } catch (e) {
    return vaultFailure('VAULT_ERROR', e);
  }
}

const CONFIG_FIELDS = ['public_key', 'fingerprint', 'totp_issuer', 'totp_label', 'totp_algorithm', 'totp_digits', 'totp_period', 'ssh_auth_method'] as const;

function create(payload: Payload, reached: Reached): IpcResponse {
  const p = payload as {
    name: string; username: string | null; password: string | null; domain: string | null; private_key: string | null;
    totp_secret?: string | null; tags: string[]; credential_type?: string | null;
  };
  const vault = oneVault(reached);
  if (isResponse(vault)) return vault;
  try {
    const config: Record<string, unknown> = {};
    for (const field of CONFIG_FIELDS) if (payload[field]) config[field] = payload[field];
    const cred = vault.runNonInteractive(() => vault.createCredential({
      name: p.name,
      username: p.username,
      password: p.password,
      domain: p.domain,
      private_key: p.private_key,
      totp_secret: p.totp_secret,
      tags: p.tags,
      credential_type: p.credential_type ?? null,
      config: Object.keys(config).length > 0 ? config : undefined,
    }));
    notifyRendererEntryChanged();
    return successResponse({ id: cred.id, name: cred.name, credential_type: cred.credential_type ?? null, created_at: cred.created_at, ...vaultField(reached) });
  } catch (e) {
    return vaultFailure('VAULT_ERROR', e);
  }
}

function remove(payload: Payload, reached: Reached): IpcResponse {
  const vault = oneVault(reached);
  if (isResponse(vault)) return vault;
  try {
    vault.runNonInteractive(() => vault.deleteCredential((payload as { id: string }).id));
    return successResponse({ success: true, ...vaultField(reached) });
  } catch (e) {
    return vaultFailure('VAULT_ERROR', e);
  }
}

async function fingerprintOf(publicKey: string): Promise<string> {
  const parts = publicKey.trim().split(/\s+/);
  if (parts.length < 2) return '';
  const hash = (await import('node:crypto')).createHash('sha256').update(Buffer.from(parts[1], 'base64')).digest('base64');
  return `SHA256:${hash.replace(/=+$/, '')}`;
}

async function generateSshKey(payload: Payload, reached: Reached): Promise<IpcResponse> {
  const { name, type, bits, curve, comment, tags } = payload as {
    name: string; type: 'ed25519' | 'rsa' | 'ecdsa'; bits: number | null; curve: string | null; comment: string | null; tags: string[];
  };
  const vault = oneVault(reached);
  if (isResponse(vault)) return vault;
  try {
    const ssh2 = await import('ssh2');
    const opts: Record<string, unknown> = {};
    if (comment) opts.comment = comment;
    if (type === 'rsa') {
      opts.bits = bits === 2048 ? 2048 : 4096;
    } else if (type === 'ecdsa') {
      const c = curve ?? 'P-256';
      opts.bits = c === 'P-521' ? 521 : c === 'P-384' ? 384 : 256;
    }
    const keyPair = ssh2.utils.generateKeyPairSync(type, opts);
    const fingerprint = await fingerprintOf(keyPair.public);
    mustStillBeWanted();
    // private_key goes at the top level so the vault encrypts it; the public key and fingerprint stay in clear config.
    const credential = vault.runNonInteractive(() => vault.createEntry({
      name,
      entry_type: 'credential',
      credential_type: 'ssh_key',
      private_key: keyPair.private,
      config: { public_key: keyPair.public, fingerprint },
      tags: tags ?? [],
    }));
    notifyRendererEntryChanged();
    // The private key is not returned: credential_read with approval reads it.
    return successResponse({ credential_id: credential.id, name: credential.name, type, fingerprint, public_key: keyPair.public, ...vaultField(reached) });
  } catch (e) {
    return errorResponse('SSH_KEYGEN_ERROR', String(e));
  }
}

export async function handleCredentialRequest(
  request: { type: string; payload?: Payload },
  state: AppState,
  agent: AgentIdentity | null,
  reached: Reached,
  stopped?: AbortSignal,
): Promise<IpcResponse> {
  const payload = request.payload ?? {};
  switch (request.type) {
    case 'CredentialList': return list(reached);
    case 'CredentialGet': return credentialGetResponse(payload, state, agent, reached, stopped);
    case 'CredentialCreate': return create(payload, reached);
    case 'CredentialDelete': return remove(payload, reached);
    case 'SshKeyGenerate': return generateSshKey(payload, reached);
    default: return errorResponse('UNKNOWN_REQUEST', `Unknown credential request ${request.type}`);
  }
}
