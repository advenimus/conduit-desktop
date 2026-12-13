/**
 * No secrets in a memory (spec M4.4), checked on every save: a `!!value!!` span becomes a vault
 * secret and the text keeps its ref; a saved secret of an open vault in plain text is refused; a ref
 * must point into the memory's own vault, where it can resolve. Plaintext spans an older writer left
 * reach agents only as [SECRET_n].
 */

import { v4 as uuidv4 } from 'uuid';
import { planConversion, type PlannedSecret } from '../secrets/secret-convert-plan.js';
import { parseRefs } from '../secrets/secret-refs.js';
import { SecretScrubber, type ScrubVault } from '../secrets/secret-scrubber.js';
import { maskSecrets } from '../secrets/inline-secrets.js';
import { isEntryNotFound } from '../vault/vault.js';

export const PLAIN_SECRET_MESSAGE =
  'This memory holds a saved password in plain text. Never put a secret in a memory: make it a vault secret with secret_create and save only its {{secret:<id>}} ref, or write it as !!value!! so Conduit turns it into one.';

export interface RefVault {
  getEntryMeta(id: string): unknown;
}

/** Why the text cannot be saved in `vaultName`; null when it holds no secret it may not. */
export function secretProblem(text: string, own: RefVault, vaultName: string, openVaults: readonly ScrubVault[]): string | null {
  for (const ref of parseRefs(text)) {
    if (!inVault(own, ref.id)) {
      return `The ref to ${ref.id} points to an entry that is not in the vault "${vaultName}", so it could never resolve there. Refer only to secrets in the memory's own vault.`;
    }
  }
  // A value written as !!value!! becomes a vault secret, so only what is left after that may not hold one.
  const kept = convertSpans(text).text;
  const scrubber = new SecretScrubber();
  if (openVaults.some((vault) => scrubber.scrub(vault, kept) !== kept)) return PLAIN_SECRET_MESSAGE;
  return null;
}

function inVault(vault: RefVault, id: string): boolean {
  try {
    vault.getEntryMeta(id);
    return true;
  } catch (err) {
    if (isEntryNotFound(err)) return false;
    throw err;
  }
}

/** The text with each `!!value!!` span replaced by a ref, and the secrets to create for them. */
export function convertSpans(text: string): { text: string; planned: readonly PlannedSecret[] } {
  const plan = planConversion(text, uuidv4);
  return { text: plan.text, planned: plan.created };
}

/** Memory text as an agent reads it: a plaintext span shows as [SECRET_n]. */
export function forAgent(text: string): string {
  return maskSecrets(text);
}

/** Memory text as a chat loads it: as forAgent, and a saved secret of its vault shows as its ref or name. */
export function forChatIn(vault: ScrubVault): (text: string) => string {
  const scrubber = new SecretScrubber();
  return (text) => scrubber.scrub(vault, forAgent(text));
}
