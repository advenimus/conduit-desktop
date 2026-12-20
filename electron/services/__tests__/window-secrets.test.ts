import { describe, expect, it } from 'vitest';
import {
  chipRefOf,
  copyableSecret,
  credentialForWindow,
  entryForWindow,
  historyForWindow,
  restoredWindowText,
  totpNow,
} from '../window-secrets.js';

const PW = 'saved-pw-1';
const KEY = '-----BEGIN KEY-----saved';
// RFC 6238 test seed ("12345678901234567890" in Base32).
const SEED = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

function full(over: Record<string, unknown> = {}) {
  return {
    id: 'e1', name: 'web', entry_type: 'web', username: 'ana', notes: null, config: {},
    password: PW, private_key: KEY, totp_secret: SEED, ...over,
  };
}

const text = (v: unknown) => JSON.stringify(v);

describe('what the window may see of an entry', () => {
  it('keeps every other field and says which secrets are saved, never the values', () => {
    const shown = entryForWindow(full());
    expect(shown).toStrictEqual({
      id: 'e1', name: 'web', entry_type: 'web', username: 'ana', notes: null, config: {},
      has_password: true, has_private_key: true, has_totp: true,
    });
  });

  it('says a secret is not saved when it is null or empty', () => {
    expect(entryForWindow(full({ password: '', private_key: null, totp_secret: undefined }))).toMatchObject({
      has_password: false, has_private_key: false, has_totp: false,
    });
  });

  it('shows plain-text !!secrets!! in notes and document text as numbered tokens', () => {
    const shown = entryForWindow(full({ notes: 'db !!n0tes-pw!! and !!other!!', config: { content: 'doc !!d0c-pw!!', other: 1 } }));
    expect(shown.notes).toBe('db [SECRET_1] and [SECRET_2]');
    expect(shown.config).toStrictEqual({ content: 'doc [SECRET_1]', other: 1 });
    expect(text(shown)).not.toMatch(/n0tes-pw|d0c-pw|other!!/);
  });

  it('leaves text with no secrets, and config with no text, as it is', () => {
    const config = { content: 42 };
    const shown = entryForWindow(full({ notes: 'plain', config }));
    expect(shown.notes).toBe('plain');
    expect(shown.config).toStrictEqual({ content: 42 });
  });
});

describe('what the window may see of a stored login', () => {
  it('has its name and metadata but no password, key or one-time password seed', () => {
    const shown = credentialForWindow({ id: 'c1', name: 'admin', username: 'root', password: PW, private_key: KEY, totp_secret: SEED, totp_digits: 6 });
    expect(shown).toStrictEqual({
      id: 'c1', name: 'admin', username: 'root', totp_digits: 6, has_password: true, has_private_key: true, has_totp: true,
    });
  });
});

describe('what the window may see of a password history row', () => {
  it('has when, who and the old username, and whether there was a password', () => {
    const row = { id: 'h1', entry_id: 'e1', username: 'old', password: PW, changed_at: '2026-01-01', changed_by: 'a@b.c' };
    expect(historyForWindow(row)).toStrictEqual({
      id: 'h1', entry_id: 'e1', username: 'old', changed_at: '2026-01-01', changed_by: 'a@b.c', has_password: true,
    });
    expect(historyForWindow({ ...row, password: null }).has_password).toBe(false);
  });
});

describe('the current one-time password', () => {
  it('is the code for now with the seconds left, from the seed and its settings', () => {
    // RFC 6238, SHA1, 8 digits, at 59 s.
    expect(totpNow({ totp_secret: SEED, config: { totp_digits: 8 } }, 59_000)).toStrictEqual({ code: '94287082', remainingSeconds: 1, period: 30 });
  });

  it('uses the saved period and algorithm', () => {
    const r = totpNow({ totp_secret: SEED, config: { totp_period: 60, totp_algorithm: 'SHA1', totp_digits: 6 } }, 61_000);
    expect(r).toMatchObject({ remainingSeconds: 59, period: 60 });
    expect(r?.code).toMatch(/^\d{6}$/);
  });

  it('defaults to six digits every 30 seconds', () => {
    expect(totpNow({ totp_secret: SEED, config: {} }, 59_000)).toStrictEqual({ code: '287082', remainingSeconds: 1, period: 30 });
  });

  it('is null when no seed is saved', () => {
    expect(totpNow({ totp_secret: null, config: {} }, 0)).toBeNull();
    expect(totpNow({ totp_secret: '', config: {} }, 0)).toBeNull();
  });
});

describe('the value a copy puts on the clipboard', () => {
  it('is the saved password, key or current code', () => {
    expect(copyableSecret(full(), 'password', 59_000)).toBe(PW);
    expect(copyableSecret(full(), 'private_key', 59_000)).toBe(KEY);
    expect(copyableSecret(full(), 'totp', 59_000)).toBe('287082');
  });

  it('is null when that secret is not saved', () => {
    expect(copyableSecret(full({ password: null, private_key: '', totp_secret: null }), 'password', 0)).toBeNull();
    expect(copyableSecret(full({ private_key: '' }), 'private_key', 0)).toBeNull();
    expect(copyableSecret(full({ totp_secret: null }), 'totp', 0)).toBeNull();
  });

  it('refuses a field that is not a saved secret', () => {
    expect(() => copyableSecret(full(), 'username' as never, 0)).toThrow('Unknown secret field');
    expect(() => copyableSecret(full(), 'totp_secret' as never, 0)).toThrow('Unknown secret field');
  });
});

describe('text the window writes back', () => {
  const stored = { notes: 'db !!n0tes-pw!!', config: { content: 'doc !!d0c-pw!!' } };

  it('gets the stored secrets put back where the window kept their tokens', () => {
    expect(restoredWindowText(stored, { notes: 'db [SECRET_1] moved', config: { content: 'x [SECRET_1]', k: 1 } })).toStrictEqual({
      notes: 'db !!n0tes-pw!! moved', config: { content: 'x !!d0c-pw!!', k: 1 },
    });
  });

  it('leaves fields the window did not send, and other fields, untouched', () => {
    const named: { name: string } = { name: 'n' };
    expect(restoredWindowText(stored, named)).toStrictEqual({ name: 'n' });
    expect(restoredWindowText(stored, { notes: null })).toStrictEqual({ notes: null });
    expect(restoredWindowText(stored, { config: { other: 1 } })).toStrictEqual({ config: { other: 1 } });
  });

  it('refuses a token the stored text does not have', () => {
    expect(() => restoredWindowText(stored, { notes: '[SECRET_2]' })).toThrow('[SECRET_2] is not a secret');
  });

  it('keeps text as typed when the stored text has no secrets', () => {
    expect(restoredWindowText({ notes: 'plain [SECRET_1]', config: {} }, { notes: 'still [SECRET_1]' })).toStrictEqual({ notes: 'still [SECRET_1]' });
    expect(restoredWindowText({ notes: null, config: {} }, { config: { content: '[SECRET_9]' } })).toStrictEqual({ config: { content: '[SECRET_9]' } });
  });
});

describe('a secret chip the window names', () => {
  it('becomes a ref the main process resolves', () => {
    expect(chipRefOf({ kind: 'secret', id: 's1', field: null, pending: true })).toMatchObject({ kind: 'secret', id: 's1', field: null, pending: true });
    expect(chipRefOf({ kind: 'secret', id: 's1' })).toMatchObject({ kind: 'secret', id: 's1', field: null, pending: false });
    for (const field of ['username', 'password', 'totp'] as const) {
      expect(chipRefOf({ kind: 'cred', id: 'c1', field, pending: false })).toMatchObject({ kind: 'cred', id: 'c1', field });
    }
    expect(chipRefOf({ kind: 'cred', id: 'c1', field: null })).toMatchObject({ kind: 'cred', field: null });
  });

  it('is refused when it has the wrong shape', () => {
    for (const raw of [
      null, 'ref', { kind: 'other', id: 's1' }, { kind: 'secret', id: '' }, { kind: 'secret', id: 7 },
      { kind: 'secret', id: 's1', field: 'password' }, { kind: 'cred', id: 'c1', field: 'private_key' },
      { kind: 'secret', id: 's1', pending: 'yes' },
    ]) {
      expect(() => chipRefOf(raw)).toThrow('Not a secret ref');
    }
  });
});

describe('edge shapes the main process meets', () => {
  it('shows an entry with no config or notes', () => {
    expect(entryForWindow({ id: 'e', password: PW })).toStrictEqual({ id: 'e', has_password: true, has_private_key: false, has_totp: false });
  });

  it('works out a one-time password with no saved settings', () => {
    expect(totpNow({ totp_secret: SEED }, 59_000)).toStrictEqual({ code: '287082', remainingSeconds: 1, period: 30 });
  });

  it('falls back to the defaults for empty or zero settings', () => {
    expect(totpNow({ totp_secret: SEED, config: { totp_algorithm: '', totp_digits: 0, totp_period: 0 } }, 59_000)).toStrictEqual({
      code: '287082', remainingSeconds: 1, period: 30,
    });
  });

  it('uses a saved SHA256 algorithm', () => {
    // RFC 6238, SHA256 seed "12345678901234567890123456789012", 8 digits, at 59 s.
    const seed256 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA';
    expect(totpNow({ totp_secret: seed256, config: { totp_algorithm: 'SHA256', totp_digits: 8 } }, 59_000)?.code).toBe('46119246');
  });

  it('keeps written document text as typed when the stored content is not text', () => {
    expect(restoredWindowText({ notes: null, config: { content: 42 } }, { config: { content: 'new [SECRET_1]' } })).toStrictEqual({
      config: { content: 'new [SECRET_1]' },
    });
  });
});
