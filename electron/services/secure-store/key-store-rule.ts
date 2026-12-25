/**
 * Whether this computer's key store protects secrets, and what that means for a saved copy at start.
 * Nothing secret is ever written unsealed: where the store does not protect it (no store at all, or
 * Linux without a system keyring, whose `basic_text` fallback is plain text in effect), the user
 * signs in and unlocks again at each start. Pure: the facts are read by key-store.ts.
 */

const LINUX_KEYRINGS: ReadonlySet<string> = new Set(['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6']);

/** no-key: the store is there but gave Conduit no key at this start. A later start may get it, so what it sealed before is kept. */
export type KeyStoreReason = 'ok' | 'unavailable' | 'weak' | 'no-key';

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

/** How a saved copy on disk looks before anything opens it. exposed: sealed with a key anyone has. */
export type SavedCopy = 'none' | 'plain' | 'exposed' | 'sealed';

export type SessionStep = 'nothing' | 'open' | 'remove' | 'keep';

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

/** A session is cheap to get again, so any copy the store does not protect is removed. One it protects but gave no key for waits. */
export function sessionCopyStep(verdict: KeyStoreVerdict, copy: SavedCopy): SessionStep {
  if (copy === 'none') return 'nothing';
  if (copy === 'plain') return 'remove';
  if (verdict.usable) return 'open';
  return verdict.reason === 'no-key' && copy === 'sealed' ? 'keep' : 'remove';
}

/**
 * The team key comes back only with the recovery passphrase or another device, so an unsealed copy
 * is used for this run before its file goes, and a sealed copy this start cannot open is kept.
 */
export function teamKeyCopyStep(verdict: KeyStoreVerdict, copy: SavedCopy): TeamKeyStep {
  if (copy === 'none') return 'nothing';
  if (verdict.usable) return copy === 'plain' ? 'reseal' : 'open';
  if (copy === 'plain') return 'hold-and-remove';
  return verdict.reason === 'weak' || copy === 'exposed' ? 'open-then-remove' : 'keep';
}

const AFTER = 'so it saves no sign-in or keys on this computer. Sign in and unlock again each time Conduit starts.';

const STORE_NAMES: Partial<Record<NodeJS.Platform, string>> = { darwin: 'the system keychain', win32: 'the Windows credential store' };

export function keyStoreNote(verdict: KeyStoreVerdict, platform: NodeJS.Platform): KeyStoreNote | null {
  if (verdict.usable) return null;
  const store = STORE_NAMES[platform];
  if (verdict.reason === 'no-key') {
    const name = store ?? 'the system keyring';
    const fix = store ? 'allow access if your computer asks' : 'unlock the keyring if your computer asks. If it has no keyring, install GNOME Keyring or KWallet';
    return {
      title: `Can't open ${name}`,
      message: `Conduit got no key from ${name} at this start, so it can't open what it saved with it, and it saves no sign-in or keys until you quit. What is sealed with that key is kept. Quit Conduit, open it again, and ${fix}. Signing in before that turns automatic unlock off.`,
    };
  }
  if (store !== undefined) {
    return { title: `Can't use ${store}`, message: `Conduit can't use ${store} right now, ${AFTER}` };
  }
  return { title: 'No system keyring found', message: `Conduit can't find a system keyring, such as GNOME Keyring or KWallet, ${AFTER}` };
}
