/**
 * Whether this computer's key store protects secrets, and what that means for a saved copy at start.
 * Nothing secret is ever written unsealed: where the store does not protect it (no store at all, or
 * Linux without a system keyring, whose `basic_text` fallback is plain text in effect), the user
 * signs in and unlocks again at each start. Pure: the facts are read by key-store.ts.
 */

const LINUX_KEYRINGS: ReadonlySet<string> = new Set(['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6']);

export type KeyStoreReason = 'ok' | 'unavailable' | 'weak';

export interface KeyStoreFacts {
  readonly platform: NodeJS.Platform;
  /** Whether the OS store says it can encrypt. */
  readonly available: boolean;
  /** 'keychain', 'dpapi', or the Linux backend name. */
  readonly backend: string;
}

export interface KeyStoreVerdict {
  readonly usable: boolean;
  readonly reason: KeyStoreReason;
  readonly backend: string;
}

/** How a saved copy on disk looks before anything opens it. */
export type SavedCopy = 'none' | 'plain' | 'sealed';

export type SessionStep = 'nothing' | 'open' | 'remove';

export type TeamKeyStep = 'nothing' | 'open' | 'reseal' | 'hold-and-remove' | 'open-then-remove' | 'keep';

export interface KeyStoreNote {
  readonly title: string;
  readonly message: string;
}

export function judgeKeyStore(facts: KeyStoreFacts): KeyStoreVerdict {
  const { platform, available, backend } = facts;
  if (!available) return { usable: false, reason: 'unavailable', backend };
  if (platform !== 'darwin' && platform !== 'win32' && !LINUX_KEYRINGS.has(backend)) return { usable: false, reason: 'weak', backend };
  return { usable: true, reason: 'ok', backend };
}

/** A session is cheap to get again, so any copy the store does not protect is removed. */
export function sessionCopyStep(verdict: KeyStoreVerdict, copy: SavedCopy): SessionStep {
  if (copy === 'none') return 'nothing';
  if (copy === 'plain' || !verdict.usable) return 'remove';
  return 'open';
}

/**
 * The team key comes back only with the recovery passphrase or another device, so an unsealed copy
 * is used for this run before its file goes, and a sealed copy this start cannot open is kept.
 */
export function teamKeyCopyStep(verdict: KeyStoreVerdict, copy: SavedCopy): TeamKeyStep {
  if (copy === 'none') return 'nothing';
  if (verdict.usable) return copy === 'plain' ? 'reseal' : 'open';
  if (copy === 'plain') return 'hold-and-remove';
  return verdict.reason === 'weak' ? 'open-then-remove' : 'keep';
}

const AFTER = 'so it saves no sign-in or keys on this computer. Sign in and unlock again each time Conduit starts.';

export function keyStoreNote(verdict: KeyStoreVerdict, platform: NodeJS.Platform): KeyStoreNote | null {
  if (verdict.usable) return null;
  if (platform === 'darwin' || platform === 'win32') {
    const store = platform === 'darwin' ? 'the system keychain' : 'the Windows credential store';
    return { title: `Can't use ${store}`, message: `Conduit can't use ${store} right now, ${AFTER}` };
  }
  return { title: 'No system keyring found', message: `Conduit can't find a system keyring, such as GNOME Keyring or KWallet, ${AFTER}` };
}
