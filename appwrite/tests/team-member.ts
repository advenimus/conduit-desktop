import { generateKeyPairSync, randomBytes } from 'node:crypto';

/** Test envelopes have the same lengths as the client's. No private key is retained. */
export function memberArgs(vault: string, user: string, role: 'admin' | 'editor' | 'viewer') {
  return {
    p_vault_id: vault, p_expected_version: 1, p_role: role,
    p_wrap: {
      user_id: user,
      ephemeral_public_key_b64: generateKeyPairSync('x25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
      encrypted_vek_b64: randomBytes(60).toString('base64'),
    },
  };
}
