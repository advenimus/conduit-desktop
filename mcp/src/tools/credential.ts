/**
 * Credential MCP tools.
 *
 * Port of crates/conduit-mcp/src/tools/credential.rs + server.rs credential methods.
 */

import type { ConduitClient } from '../ipc-client.js';
import { ID, TAGS } from './limits.js';
import { LIST_VAULT_PARAM, VAULT_PARAM } from './vault-param.js';

type VaultArgs = { vault?: unknown };

/** The vault a result came from, when the app said. */
function vaultOf(result: Record<string, unknown>): { vault?: unknown } {
  return result.vault === undefined ? {} : { vault: result.vault };
}

// ---------- credential_list ----------

export function credentialListDefinition() {
  return {
    name: 'credential_list',
    description:
      'List stored credentials (metadata only, no secrets) in every open vault, or in one vault. ' +
      'Each credential says which vault it is in; skipped_vaults lists open vaults that were not read because they are locked or outside the reach of this chat.',
    inputSchema: {
      type: 'object' as const,
      properties: { vault: LIST_VAULT_PARAM },
      required: [],
    },
  };
}

export async function credentialList(client: ConduitClient, args: VaultArgs = {}): Promise<unknown> {
  const { credentials, skipped_vaults } = await client.credentialList(args.vault);

  return {
    skipped_vaults,
    credentials: credentials.map((c) => ({
      id: c.id,
      name: c.name,
      username: c.username ?? null,
      has_password: c.has_password ?? false,
      has_private_key: c.has_private_key ?? false,
      has_totp: c.has_totp ?? false,
      domain: c.domain ?? null,
      tags: c.tags ?? [],
      credential_type: c.credential_type ?? null,
      created_at: c.created_at ?? '',
      ...vaultOf(c),
    })),
  };
}

// ---------- credential_create ----------

export function credentialCreateDefinition() {
  return {
    name: 'credential_create',
    description: 'Store a new credential in a vault. The result says which vault it was saved in.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        vault: VAULT_PARAM,
        name: { type: 'string', description: 'Credential name' },
        username: { type: 'string', description: 'Username' },
        password: { type: 'string', description: 'Password (encrypted at rest)' },
        domain: { type: 'string', description: 'Domain (for Windows auth)' },
        private_key: { type: 'string', description: 'SSH private key' },
        tags: {
          ...TAGS,
          description: 'Tags for organization',
          default: [],
        },
        credential_type: {
          type: 'string',
          description: 'Credential type: "generic" (default) or "ssh_key"',
          enum: ['generic', 'ssh_key'],
        },
        public_key: {
          type: 'string',
          description: 'SSH public key (for ssh_key type)',
        },
        fingerprint: {
          type: 'string',
          description: 'SSH key fingerprint (for ssh_key type)',
        },
        totp_secret: {
          type: 'string',
          description: 'TOTP secret key (Base32 encoded, for generic credentials)',
        },
        totp_issuer: {
          type: 'string',
          description: 'TOTP issuer name (e.g. "GitHub")',
        },
        totp_label: {
          type: 'string',
          description: 'TOTP account label (e.g. "user@example.com")',
        },
      },
      required: ['name'],
    },
  };
}

export async function credentialCreate(
  client: ConduitClient,
  args: {
    name: string;
    username?: string;
    password?: string;
    domain?: string;
    private_key?: string;
    tags?: string[];
    credential_type?: string;
    public_key?: string;
    fingerprint?: string;
    totp_secret?: string;
    totp_issuer?: string;
    totp_label?: string;
    vault?: unknown;
  },
): Promise<unknown> {
  const credential = await client.credentialCreate(
    args.name,
    args.username ?? null,
    args.password ?? null,
    args.domain ?? null,
    args.private_key ?? null,
    args.tags ?? [],
    args.credential_type ?? null,
    args.public_key ?? null,
    args.fingerprint ?? null,
    args.totp_secret ?? null,
    args.totp_issuer ?? null,
    args.totp_label ?? null,
    args.vault,
  );

  return {
    id: credential.id,
    name: credential.name,
    credential_type: credential.credential_type ?? null,
    created_at: credential.created_at,
    ...vaultOf(credential),
  };
}

// ---------- credential_read ----------

export function credentialReadDefinition() {
  return {
    name: 'credential_read',
    description:
      'Read a credential without its secret values. You get password_ref (and totp_ref when a one-time password is set up): ' +
      'put that ref in terminal_execute, terminal_send_keys, rdp_type, vnc_type, website_type, website_fill_input or ' +
      'connection_open and Conduit types the real value for you. You never need to see a password to use it. ' +
      'Set reveal: true only when the user truly needs the plain value shown (for example to read it out to them); ' +
      'Conduit then asks the user and waits until they answer; the call fails with APPROVAL_DENIED, and any note they wrote, if they deny. ' +
      'has_conflict is true when devices saved different values and the conflict is not resolved yet. ' +
      'Copies of a vault can hold the same credential id, so name the vault the credential is in.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        vault: VAULT_PARAM,
        credential_id: { type: 'string', ...ID, description: 'UUID of the credential' },
        reveal: {
          type: 'boolean',
          description: 'Ask the user to show the plain password and private key (default false)',
        },
        purpose: {
          type: 'string',
          description: 'Why you need the plain value. Required with reveal; the user reads it before deciding.',
        },
      },
      required: ['credential_id'],
    },
  };
}

export async function credentialRead(
  client: ConduitClient,
  args: { credential_id: string; reveal?: boolean; purpose?: string; vault?: unknown },
): Promise<unknown> {
  const reveal = args.reveal === true;
  if (reveal && !args.purpose?.trim()) {
    throw new Error('purpose is required with reveal: say why the plain value is needed.');
  }
  const credential = await client.credentialGet(args.credential_id, reveal ? { purpose: args.purpose!.trim() } : undefined, args.vault);

  return {
    id: credential.id,
    name: credential.name,
    username: credential.username ?? null,
    domain: credential.domain ?? null,
    password_ref: credential.password_ref ?? null,
    totp_ref: credential.totp_ref ?? null,
    has_password: credential.has_password === true,
    has_private_key: credential.has_private_key === true,
    revealed: credential.revealed === true,
    ...(credential.revealed === true ? { password: credential.password ?? null, private_key: credential.private_key ?? null } : {}),
    credential_type: credential.credential_type ?? null,
    public_key: credential.public_key ?? null,
    fingerprint: credential.fingerprint ?? null,
    has_totp: credential.has_totp ?? false,
    totp_issuer: credential.totp_issuer ?? null,
    totp_label: credential.totp_label ?? null,
    totp_algorithm: credential.totp_algorithm ?? null,
    totp_digits: credential.totp_digits ?? null,
    totp_period: credential.totp_period ?? null,
    has_conflict: credential.has_conflict === true,
    ...vaultOf(credential),
  };
}

// ---------- credential_delete ----------

export function credentialDeleteDefinition() {
  return {
    name: 'credential_delete',
    description: 'Delete a credential from a vault. The result says which vault it was deleted from.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        vault: VAULT_PARAM,
        credential_id: { type: 'string', ...ID, description: 'UUID of the credential to delete' },
      },
      required: ['credential_id'],
    },
  };
}

export async function credentialDelete(
  client: ConduitClient,
  args: { credential_id: string; vault?: unknown },
): Promise<unknown> {
  const result = await client.credentialDelete(args.credential_id, args.vault);
  return {
    success: true,
    deleted_id: args.credential_id,
    ...vaultOf(result),
  };
}
