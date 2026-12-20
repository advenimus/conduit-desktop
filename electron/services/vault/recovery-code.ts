/**
 * The team recovery passphrase: a random code of 28 symbols from Crockford's base32 alphabet
 * (140 bits), in lowercase so a phone keyboard that does not capitalize types it as shown, shown and
 * used for the key derivation as 7 groups of 4 joined by "-". The backup
 * row's `kdf_algorithm` names which kind of passphrase made it, so an app can offer a new one to a
 * user whose backup came from the older 6-word passphrase.
 */

import crypto from 'node:crypto';

export const RECOVERY_CODE_ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
export const RECOVERY_CODE_LENGTH = 28;
const GROUP_LENGTH = 4;

/** `kdf_algorithm` of a backup made with a recovery code. */
export const RECOVERY_KDF_CODE = 'pbkdf2-sha256-600k-code140';

export function generateRecoveryCode(): string {
  const symbols = Array.from({ length: RECOVERY_CODE_LENGTH }, () => RECOVERY_CODE_ALPHABET[crypto.randomInt(RECOVERY_CODE_ALPHABET.length)]);
  return groups(symbols.join(''));
}

function groups(symbols: string): string {
  return (symbols.match(new RegExp(`.{1,${GROUP_LENGTH}}`, 'g')) ?? []).join('-');
}

/** A typed code in its stored form (case, spaces, dashes and look-alike letters forgiven); null when it is no code. */
export function canonicalRecoveryCode(input: string): string | null {
  const symbols = input.toLowerCase().replace(/[\s-]/g, '').replace(/o/g, '0').replace(/[il]/g, '1');
  if (symbols.length !== RECOVERY_CODE_LENGTH) return null;
  for (const s of symbols) if (!RECOVERY_CODE_ALPHABET.includes(s)) return null;
  return groups(symbols);
}

/** What to try as the passphrase, in order: the text as typed (an older 6-word passphrase), then its code form. */
export function recoveryPassphraseCandidates(input: string): string[] {
  const typed = input.trim();
  const code = canonicalRecoveryCode(typed);
  return code === null || code === typed ? [typed] : [typed, code];
}

/** A backup made with anything but a recovery code: the user should make a new passphrase. */
export function recoveryBackupOutdated(kdfAlgorithm: unknown): boolean {
  return kdfAlgorithm !== RECOVERY_KDF_CODE;
}
