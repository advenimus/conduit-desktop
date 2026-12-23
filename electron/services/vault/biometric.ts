/**
 * Biometric vault unlock service.
 *
 * Stores the master password encrypted behind a platform biometric gate:
 * - macOS: LAContext authentication (Touch ID / Apple Watch / passcode) + Keychain (the OS secure store)
 * - Windows: Windows Hello (UserConsentVerifier, see windows-hello.ts) + DPAPI (the OS secure store)
 * - Linux: Stub (no biometric prompt)
 *
 * NOTE: We do NOT use Electron's `systemPreferences.promptTouchID()` because it
 * uses `LAPolicyDeviceOwnerAuthenticationWithBiometrics` which only supports
 * Touch ID/Face ID hardware. Our Swift helper uses `LAPolicyDeviceOwnerAuthentication`
 * which also supports Apple Watch unlock and device passcode fallback.
 *
 * The encrypted password is persisted in `{dataDir}/biometric/{vaultKey}.bio.enc`
 * where vaultKey is a SHA-256 hash of the vault lineage (vaultLineageToKey), or of the
 * vault file path for entries stored before lineage keys (vaultPathToKey).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { safeStorage } from 'electron';
import { getDataDir } from '../env-config.js';
import { openSecret, sealSecret, secureStoreAvailable, secureStoreBusy } from '../secure-store/secure-store.js';
import { overwriteFileAtomic } from '../sync/paths.js';
import { biometricFilePath, moveKeyFile, removeAllKeyFiles } from './biometric-keys.js';
import { BiometricCancelledError, type BiometricGate } from './biometric-gate.js';
import { windowsHelloGate } from './windows-hello.js';

export { vaultLineageToKey } from './biometric-keys.js';

const execFileAsync = promisify(execFile);

// -- Public interface --

export interface BiometricService {
  /** Check if biometric/watch authentication is available and encryption is supported. */
  isAvailable(): Promise<boolean>;

  /** Check if a stored biometric credential exists for the given vault. */
  isEnabledForVault(vaultKey: string): boolean;

  /** Encrypt and store the master password behind the biometric gate. */
  storePassword(vaultKey: string, masterPassword: string): Promise<void>;

  /**
   * Prompt for biometric authentication and retrieve the stored password.
   * Rejects if the user cancels or biometric fails.
   */
  retrievePassword(vaultKey: string, reason: string): Promise<string>;

  /**
   * One prompt, then the stored password of each vault named, by key. A vault with no entry, or
   * one that cannot be read, is left out. Rejects if the user cancels, biometric fails, or the OS
   * secure store gave no key at this start.
   */
  retrievePasswords(vaultKeys: readonly string[], reason: string): Promise<Map<string, string>>;

  /** Touch ID (or the device passcode) confirms the person, with no stored password involved. */
  authenticate(reason: string): Promise<boolean>;

  /** Remove stored biometric data for a specific vault. */
  removePassword(vaultKey: string): void;

  /** Remove all stored biometric data (all vaults). */
  removeAll(): void;
}

// -- Helpers --

/** Derive a filesystem-safe key from a vault file path. */
export function vaultPathToKey(vaultPath: string): string {
  return crypto.createHash('sha256').update(vaultPath).digest('hex');
}

function getBiometricDir(): string {
  return path.join(getDataDir(), 'biometric');
}

function getEncFilePath(vaultKey: string): string {
  return biometricFilePath(getBiometricDir(), vaultKey);
}

/** Moves a stored entry from one key to another (legacy path key to lineage key). Never throws. */
export function moveKey(fromKey: string, toKey: string): boolean {
  return moveKeyFile(getBiometricDir(), fromKey, toKey);
}

function ensureBiometricDir(): void {
  const dir = getBiometricDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

// -- macOS native auth helper --
//
// A compiled Swift binary that uses LAContext with deviceOwnerAuthentication
// (supports Touch ID, Apple Watch, AND device passcode — unlike Electron's
// promptTouchID which only supports biometric hardware).

const SWIFT_SOURCE = `
import Foundation
import LocalAuthentication

let mode = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "check"

if mode == "check" {
    let context = LAContext()
    var error: NSError?
    let canEvaluate = context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error)
    print(canEvaluate ? "available" : "unavailable")
    exit(0)
} else if mode == "auth" {
    let reason = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : "authenticate"
    let context = LAContext()
    let semaphore = DispatchSemaphore(value: 0)
    var exitCode: Int32 = 1
    context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { success, authError in
        if success {
            print("success")
            exitCode = 0
        } else {
            let code = (authError as NSError?)?.code ?? -1
            // LAError.userCancel = -2, LAError.systemCancel = -4, LAError.appCancel = -9
            if code == -2 || code == -4 || code == -9 {
                print("cancelled")
            } else {
                print("error:\\(authError?.localizedDescription ?? "unknown")")
            }
        }
        semaphore.signal()
    }
    semaphore.wait()
    exit(exitCode)
} else {
    print("error:unknown mode")
    exit(1)
}
`;

function getAuthHelperPath(): string {
  return path.join(getDataDir(), 'conduit-auth');
}

let helperReady: Promise<string> | null = null;

/**
 * Ensure the compiled Swift auth helper binary exists.
 * Compiles on first call, caches the binary for subsequent calls.
 */
function ensureAuthHelper(): Promise<string> {
  if (helperReady) return helperReady;

  helperReady = (async () => {
    const binaryPath = getAuthHelperPath();

    // Check if already compiled
    if (fs.existsSync(binaryPath)) {
      return binaryPath;
    }

    // Write Swift source and compile
    ensureBiometricDir();
    const srcPath = path.join(getBiometricDir(), 'conduit-auth.swift');
    fs.writeFileSync(srcPath, SWIFT_SOURCE);

    try {
      await execFileAsync('swiftc', [
        '-O', srcPath,
        '-o', binaryPath,
        '-framework', 'LocalAuthentication',
        '-framework', 'Foundation',
      ], { timeout: 30_000 });

      // Clean up source after successful compile
      try { fs.unlinkSync(srcPath); } catch { /* ignore */ }

      return binaryPath;
    } catch (err) {
      // Clean up on failure
      helperReady = null;
      try { fs.unlinkSync(srcPath); } catch { /* ignore */ }
      throw new Error(`Failed to compile auth helper: ${err}`);
    }
  })();

  return helperReady;
}

/**
 * Run the native auth helper with the given arguments. It exits with status 1 for anything but
 * success, so its answer ("cancelled", "error:...") is read from a failed run too.
 */
async function runAuthHelper(...args: string[]): Promise<string> {
  const binaryPath = await ensureAuthHelper();
  try {
    const { stdout } = await execFileAsync(binaryPath, args, { timeout: 60_000 });
    return stdout.trim();
  } catch (err) {
    const stdout = (err as { stdout?: unknown } | null)?.stdout;
    const answer = typeof stdout === 'string' ? stdout.trim() : '';
    if (answer === '') throw err;
    return answer;
  }
}

const macTouchIdGate: BiometricGate = {
  async available() {
    try {
      return (await runAuthHelper('check')) === 'available';
    } catch {
      return false;
    }
  },
  prompt: (reason) => runAuthHelper('auth', reason),
};

// -- Gated implementation: the OS prompt, then the password sealed by the OS secure store --

const RESTART_FOR_KEY_STORE = "This computer's secure storage is not available right now. Quit Conduit and open it again, or unlock with your password.";

type StoredPassword = { kind: 'ok'; password: string } | { kind: 'busy' } | { kind: 'removed' };

class GatedBiometricService implements BiometricService {
  constructor(private readonly gate: BiometricGate) {}

  async isAvailable(): Promise<boolean> {
    try {
      if (!(await secureStoreAvailable(safeStorage))) return false;
      return await this.gate.available();
    } catch {
      return false;
    }
  }

  isEnabledForVault(vaultKey: string): boolean {
    try {
      return fs.existsSync(getEncFilePath(vaultKey));
    } catch {
      return false;
    }
  }

  async storePassword(vaultKey: string, masterPassword: string): Promise<void> {
    if (!(await secureStoreAvailable(safeStorage))) {
      throw new Error('Encryption is not available on this system');
    }

    const encrypted = await sealSecret(safeStorage, masterPassword);
    ensureBiometricDir();
    overwriteFileAtomic(getEncFilePath(vaultKey), encrypted);
  }

  async retrievePassword(vaultKey: string, reason: string): Promise<string> {
    const filePath = getEncFilePath(vaultKey);

    if (!fs.existsSync(filePath)) {
      throw new Error('No biometric credential stored for this vault');
    }

    await this.promptOrThrow(reason);
    const stored = await this.openStored(vaultKey);
    if (stored.kind === 'busy') throw new Error(RESTART_FOR_KEY_STORE);
    if (stored.kind === 'removed') throw new Error('Stored biometric credential is corrupted. Please unlock with your password.');
    return stored.password;
  }

  async retrievePasswords(vaultKeys: readonly string[], reason: string): Promise<Map<string, string>> {
    const stored = vaultKeys.filter((key) => fs.existsSync(getEncFilePath(key)));
    if (stored.length === 0) throw new Error('No biometric credential stored for these vaults');
    await this.promptOrThrow(reason);
    const out = new Map<string, string>();
    for (const key of stored) {
      const entry = await this.openStored(key);
      // One key opens every entry, so the rest would fail the same way.
      if (entry.kind === 'busy') throw new Error(RESTART_FOR_KEY_STORE);
      if (entry.kind === 'ok') out.set(key, entry.password);
    }
    return out;
  }

  /** Touch ID, Apple Watch or the device passcode on macOS; Windows Hello on Windows. */
  private async promptOrThrow(reason: string): Promise<void> {
    const result = await this.gate.prompt(reason);
    if (result === 'cancelled') {
      throw new BiometricCancelledError();
    }
    if (result !== 'success') {
      throw new Error(result.startsWith('error:') ? result.slice(6) : 'Authentication failed');
    }
  }

  /** Only after a prompt succeeded. A corrupted entry is removed so the user isn't stuck; one the OS store has no key for in this run is kept. */
  private async openStored(vaultKey: string): Promise<StoredPassword> {
    const filePath = getEncFilePath(vaultKey);
    try {
      const encrypted = fs.readFileSync(filePath);
      const password = await openSecret(safeStorage, encrypted, (sealed) => overwriteFileAtomic(filePath, sealed));
      return { kind: 'ok', password };
    } catch (err) {
      if (secureStoreBusy(err)) {
        console.warn('[biometric] the OS secure store gave no key at this start; the stored password is kept');
        return { kind: 'busy' };
      }
      console.warn('[biometric] the OS secure store could not open a stored password; it is removed', { name: err instanceof Error ? err.name : 'Error' });
      this.removePassword(vaultKey);
      return { kind: 'removed' };
    }
  }

  async authenticate(reason: string): Promise<boolean> {
    try {
      return (await this.gate.prompt(reason)) === 'success';
    } catch {
      return false;
    }
  }

  removePassword(vaultKey: string): void {
    const filePath = getEncFilePath(vaultKey);
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch {
      // Best-effort cleanup
    }
  }

  removeAll(): void {
    removeAllKeyFiles(getBiometricDir());
  }
}

// -- Stub implementation (Linux: no biometric prompt) --

class StubBiometricService implements BiometricService {
  async isAvailable(): Promise<boolean> {
    return false;
  }

  isEnabledForVault(_vaultKey: string): boolean {
    return false;
  }

  async storePassword(_vaultKey: string, _masterPassword: string): Promise<void> {
    throw new Error('Biometric unlock is not supported on this platform');
  }

  async retrievePassword(_vaultKey: string, _reason: string): Promise<string> {
    throw new Error('Biometric unlock is not supported on this platform');
  }

  async retrievePasswords(_vaultKeys: readonly string[], _reason: string): Promise<Map<string, string>> {
    throw new Error('Biometric unlock is not supported on this platform');
  }

  async authenticate(_reason: string): Promise<boolean> {
    return false;
  }

  removePassword(_vaultKey: string): void {
    // No-op
  }

  removeAll(): void {
    // No-op
  }
}

// -- Factory --

let instance: BiometricService | null = null;

/** Get the platform-appropriate biometric service singleton. */
export function getBiometricService(): BiometricService {
  if (!instance) {
    if (process.platform === 'darwin') instance = new GatedBiometricService(macTouchIdGate);
    else if (process.platform === 'win32') instance = new GatedBiometricService(windowsHelloGate);
    else instance = new StubBiometricService();
  }
  return instance;
}
