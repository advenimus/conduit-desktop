/** Which stored secrets a request would type somewhere: refs in the text it types, or a stored credential by id. */

import { hasRefs, parseRefs, type ParsedRef } from '../services/secrets/secret-refs.js';

interface TypedRequest {
  readonly type: string;
  readonly payload?: Record<string, unknown>;
}

/** Text fields that are typed into a session or connection. */
const TYPED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  TerminalExecute: ['command'],
  RdpType: ['text'],
  VncType: ['text'],
  WebSessionType: ['text'],
  WebSessionFillInput: ['value'],
  ConnectionOpen: ['username', 'password'],
};

/** Byte-array fields (terminal keystrokes) that may hold refs. */
export const TYPED_BYTES: Readonly<Record<string, string>> = {
  TerminalSendKeys: 'data',
};

/** Requests that sign in with a stored credential named by id. */
const CREDENTIAL_ID_FIELD: Readonly<Record<string, string>> = {
  ConnectionOpen: 'credential_id',
};

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** What in a request would put a stored secret somewhere. */
export interface SecretUse {
  readonly textFields: readonly string[];
  /** Keystroke bytes decoded to text, when they hold refs. */
  readonly decoded: string | null;
  readonly refs: readonly ParsedRef[];
  readonly credentialId: string | null;
}

export function secretUseOf(request: TypedRequest): SecretUse | null {
  const payload = request.payload ?? {};
  const textFields = (TYPED_FIELDS[request.type] ?? []).filter((f) => typeof payload[f] === 'string' && hasRefs(payload[f] as string));
  const bytesField = TYPED_BYTES[request.type];
  let decoded: string | null = null;
  if (bytesField && Array.isArray(payload[bytesField])) {
    try {
      const text = utf8.decode(Uint8Array.from(payload[bytesField] as number[]));
      if (hasRefs(text)) decoded = text;
    } catch {
      // Not valid UTF-8 (raw control bytes): refs can't be in it.
    }
  }
  const credField = CREDENTIAL_ID_FIELD[request.type];
  const credentialId = credField && typeof payload[credField] === 'string' && payload[credField] ? (payload[credField] as string) : null;
  const texts = [...textFields.map((f) => payload[f] as string), ...(decoded !== null ? [decoded] : [])];
  const refs = texts.flatMap((t) => parseRefs(t));
  if (refs.length === 0 && credentialId === null) return null;
  return { textFields, decoded, refs, credentialId };
}
