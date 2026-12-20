/**
 * What the window part of the app may see of saved secrets: that one is saved, never its value.
 * Copying, typing and the current one-time password are worked out here in the main process.
 * Plain-text !!secrets!! left in notes and document text reach the window as [SECRET_n] tokens,
 * and text the window writes back gets them put back.
 */

import { TOTP } from 'otpauth';
import { maskSecrets, redactSecrets, restoreSecrets } from './secrets/inline-secrets.js';
import type { ParsedRef } from './secrets/secret-refs.js';

type SecretKey = 'password' | 'private_key' | 'totp_secret';
type WithSecrets = { [K in SecretKey]?: string | null };

export interface SecretFlags {
  has_password: boolean;
  has_private_key: boolean;
  has_totp: boolean;
}

export type Hidden<T> = Omit<T, SecretKey> & SecretFlags;

function present(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function withoutSecrets<T extends WithSecrets>(record: T): Hidden<T> {
  const { password, private_key, totp_secret, ...rest } = record;
  return { ...rest, has_password: present(password), has_private_key: present(private_key), has_totp: present(totp_secret) };
}

interface WindowText {
  notes?: string | null;
  config?: Record<string, unknown>;
}

function maskedText<T extends WindowText>(entry: T): T {
  const out = { ...entry };
  if (typeof entry.notes === 'string') out.notes = maskSecrets(entry.notes);
  if (entry.config !== undefined && typeof entry.config.content === 'string') {
    out.config = { ...entry.config, content: maskSecrets(entry.config.content) };
  }
  return out;
}

/** An entry as the window sees it: no saved secret, and plain-text secrets in its text as tokens. */
export function entryForWindow<T extends WithSecrets & WindowText>(entry: T): Hidden<T> {
  return maskedText(withoutSecrets(entry));
}

/** Entry metadata (which has no saved secrets) with its plain-text secrets as tokens. */
export function metaForWindow<T extends WindowText>(entry: T): T {
  return maskedText(entry);
}

/** A stored login as the window sees it. */
export function credentialForWindow<T extends WithSecrets>(credential: T): Hidden<T> {
  return withoutSecrets(credential);
}

export interface HistoryRow {
  id: string;
  entry_id: string;
  username: string | null;
  password: string | null;
  changed_at: string;
  changed_by: string | null;
}

/** A password history row as the window sees it: when and who, and whether there was a password. */
export function historyForWindow(row: HistoryRow): Omit<HistoryRow, 'password'> & { has_password: boolean } {
  return {
    id: row.id,
    entry_id: row.entry_id,
    username: row.username,
    changed_at: row.changed_at,
    changed_by: row.changed_by,
    has_password: present(row.password),
  };
}

export interface TotpCode {
  code: string;
  remainingSeconds: number;
  period: number;
}

interface TotpSource {
  totp_secret?: string | null;
  config?: Record<string, unknown>;
}

const DEFAULT_PERIOD = 30;
const DEFAULT_DIGITS = 6;
const DEFAULT_ALGORITHM = 'SHA1';

function setting<T>(config: Record<string, unknown> | undefined, key: string, kind: 'number' | 'string', fallback: T): T {
  const value = config?.[key];
  return typeof value === kind && value !== '' && value !== 0 ? (value as T) : fallback;
}

/** The one-time password for `nowMs` and the whole seconds until the next; null with no seed. */
export function totpNow(source: TotpSource, nowMs: number): TotpCode | null {
  if (!present(source.totp_secret)) return null;
  const period = setting(source.config, 'totp_period', 'number', DEFAULT_PERIOD);
  const totp = new TOTP({
    secret: source.totp_secret,
    algorithm: setting(source.config, 'totp_algorithm', 'string', DEFAULT_ALGORITHM),
    digits: setting(source.config, 'totp_digits', 'number', DEFAULT_DIGITS),
    period,
  });
  const seconds = Math.floor(nowMs / 1000);
  return { code: totp.generate({ timestamp: nowMs }), remainingSeconds: period - (seconds % period), period };
}

export type SecretField = 'password' | 'private_key' | 'totp';

/** The value a copy of `field` puts on the clipboard, or null when it is not saved. */
export function copyableSecret(entry: WithSecrets & TotpSource, field: SecretField, nowMs: number): string | null {
  if (field === 'password') return present(entry.password) ? entry.password : null;
  if (field === 'private_key') return present(entry.private_key) ? entry.private_key : null;
  if (field === 'totp') return totpNow(entry, nowMs)?.code ?? null;
  throw new Error('Unknown secret field');
}

function restored(stored: string | null | undefined, text: string): string {
  const redacted = redactSecrets(stored ?? '');
  return redacted.secrets.length === 0 ? text : restoreSecrets(text, redacted).text;
}

/**
 * The window's edit with the stored secrets put back where it kept their tokens. Throws, saving
 * nothing, on a token the stored text does not have.
 */
export function restoredWindowText<T extends object>(stored: Required<WindowText>, input: T): T {
  const text = input as WindowText;
  const out: WindowText = { ...text };
  if (typeof text.notes === 'string') out.notes = restored(stored.notes, text.notes);
  if (text.config !== undefined && typeof text.config.content === 'string') {
    const content = stored.config.content;
    out.config = { ...text.config, content: restored(typeof content === 'string' ? content : null, text.config.content) };
  }
  return out as T;
}

const CRED_FIELDS: ReadonlySet<unknown> = new Set(['username', 'password', 'totp']);

/** The ref behind a secret chip the window names ({kind, id, field, pending}); throws on any other shape. */
export function chipRefOf(raw: unknown): ParsedRef {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const field = r.field ?? null;
  const pending = r.pending ?? false;
  const shapeOk = typeof r.id === 'string' && r.id !== '' && typeof pending === 'boolean'
    && ((r.kind === 'secret' && field === null) || (r.kind === 'cred' && (field === null || CRED_FIELDS.has(field))));
  if (!shapeOk) throw new Error('Not a secret ref');
  return {
    kind: r.kind as ParsedRef['kind'],
    id: r.id as string,
    pending: pending as boolean,
    label: null,
    field: field as ParsedRef['field'],
    start: 0,
    end: 0,
    raw: '',
  };
}
