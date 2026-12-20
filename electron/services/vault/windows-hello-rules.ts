/**
 * The pure part of Windows Hello: which Windows can show it, the ids and arguments the helper
 * needs, and what its answer means. Only an exact "Verified" from Windows counts as the person.
 */

import crypto from 'node:crypto';

/** Namespace of the Windows Runtime's ids for generic interfaces. */
const WINRT_PINTERFACE_NAMESPACE = '11f47ad5-7b73-42c0-abae-878b1e16adee';
const IASYNC_OPERATION_PIID = '{9fc2b0bb-e446-44e2-aa61-9cab8f636af2}';

function formatGuid(bytes: Buffer): string {
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** The interface id of a generic Windows Runtime interface instance, from its type signature. */
export function winrtParameterizedIid(signature: string): string {
  const namespace = Buffer.from(WINRT_PINTERFACE_NAMESPACE.replace(/-/g, ''), 'hex');
  const hash = crypto.createHash('sha1').update(namespace).update(signature, 'utf8').digest();
  const id = Buffer.from(hash.subarray(0, 16));
  id[6] = (id[6] & 0x0f) | 0x50;
  id[8] = (id[8] & 0x3f) | 0x80;
  return formatGuid(id);
}

const ANSWER_PREFIX = 'conduit-hello:';
const DID_NOT_WORK = "Windows Hello didn't work. Unlock with your master password.";

/** UserConsentVerificationResult values other than Verified and Canceled, in plain words. */
const FAILURES: ReadonlyMap<string, string> = new Map([
  ['DeviceNotPresent', "Windows Hello isn't set up on this computer."],
  ['NotConfiguredForUser', 'Set up Windows Hello in Windows Settings first.'],
  ['DisabledByPolicy', 'Windows Hello is turned off on this computer by your organization.'],
  ['DeviceBusy', 'Windows Hello is busy. Try again.'],
  ['RetriesExhausted', 'Too many tries. Unlock with your master password.'],
]);

/** The helper's one answer line, without its prefix; null when there is not exactly one. */
function answerOf(stdout: string): string | null {
  const answers = stdout
    .split(/\r?\n/)
    .filter((line) => line.startsWith(ANSWER_PREFIX))
    .map((line) => line.slice(ANSWER_PREFIX.length));
  return answers.length === 1 ? answers[0] : null;
}

/** The helper's output as the shared prompt protocol: success, cancelled, or error:<message>. */
export function verificationAnswer(stdout: string): string {
  const answer = answerOf(stdout);
  if (answer === 'Verified') return 'success';
  if (answer === 'Canceled') return 'cancelled';
  const failure = FAILURES.get(answer ?? '') ?? DID_NOT_WORK;
  return `error:${failure}`;
}

export function availabilityAnswer(stdout: string): boolean {
  return answerOf(stdout) === 'Available';
}

/** The window-owned Windows Hello request first shipped in Windows build 22000. */
const FIRST_HELLO_BUILD = 22000;

/** `os.release()` on Windows, such as "10.0.22631". */
export function helloWindowsBuild(release: string): boolean {
  const m = /^10\.0\.(\d+)$/.exec(release);
  return m !== null && Number(m[1]) >= FIRST_HELLO_BUILD;
}

/** The HWND inside Electron's native window handle, as digits for the helper; null for none. */
export function windowHandleArg(handle: Buffer | null): string | null {
  let value: bigint;
  if (handle?.length === 8) value = handle.readBigUInt64LE(0);
  else if (handle?.length === 4) value = BigInt(handle.readUInt32LE(0));
  else return null;
  return value === 0n ? null : value.toString(10);
}

const DEFAULT_WINDOWS_DIR = 'C:\\Windows';
const DRIVE_PATH = /^[A-Za-z]:\\/;

/** Windows PowerShell 5.1 by its full path, so no other powershell.exe on PATH runs instead. */
export function powerShellCommand(systemRoot: string | undefined, script: string): { file: string; args: string[] } {
  const root = DRIVE_PATH.test(systemRoot ?? '') ? (systemRoot as string) : DEFAULT_WINDOWS_DIR;
  const file = `${root.replace(/\\+$/, '')}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
  return { file, args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')] };
}

/** IAsyncOperation<UserConsentVerificationResult>, which the window-owned request hands back. */
export const VERIFICATION_OPERATION_IID = winrtParameterizedIid(
  `pinterface(${IASYNC_OPERATION_PIID};enum(Windows.Security.Credentials.UI.UserConsentVerificationResult;i4))`,
);
