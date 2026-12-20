// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { trustEndSignalOf } from '../trust-end-signals.js';

const FILE = '/v/home.conduit';
const status = (over: Record<string, unknown>) => ({ event: 'sync:state-changed', payload: { lineageId: 'lin-1', kind: 'up-to-date', pauseReason: null, prompts: [], ...over } });
const fromEvent = (e: { event: string; payload: unknown }) => trustEndSignalOf({ kind: 'event', channel: e.event, payload: e.payload });

describe('a master password change learned while the vault is open', () => {
  it('ends trust as soon as sync pauses for a newer, legacy or concurrent password', () => {
    for (const reason of ['epoch-newer', 'epoch-legacy', 'epoch-concurrent']) {
      expect(fromEvent(status({ kind: 'paused', pauseReason: reason }))).toEqual({ vaultId: 'lin-1', path: null, cause: 'password-change' });
    }
  });

  it('ends trust when the password prompt is open behind another pause reason', () => {
    for (const kind of ['epoch-newer', 'epoch-legacy', 'epoch-concurrent']) {
      const payload = status({ kind: 'paused', pauseReason: 'side-files', prompts: [{ kind: 'side-files', id: 's' }, { kind, id: kind }] });
      expect(fromEvent(payload)).toEqual({ vaultId: 'lin-1', path: null, cause: 'password-change' });
    }
  });

  it('keeps trust for every other sync state', () => {
    for (const pauseReason of [null, 'side-files', 'displaced', 'kill-switch', 'foreign-other-vault', 'error-backoff']) {
      expect(fromEvent(status({ pauseReason, prompts: [{ kind: 'file-missing', id: 'f', path: FILE }] }))).toBeNull();
    }
  });

  it('ignores a malformed status', () => {
    for (const payload of [null, undefined, 'x', 7, { pauseReason: 'epoch-newer' }, { lineageId: '', pauseReason: 'epoch-newer', prompts: [] }, { lineageId: 'lin-1', pauseReason: null, prompts: 'epoch-newer' }, { lineageId: 'lin-1', pauseReason: null, prompts: [null, 'epoch-newer'] }]) {
      expect(fromEvent({ event: 'sync:state-changed', payload })).toBeNull();
    }
  });
});

describe('a master password change learned at unlock', () => {
  it('ends trust when the open took a newer password, or could not tell', () => {
    for (const via of ['s-newer', 'legacy-change', 'needs-wrap', 'no-w'] as const) {
      expect(trustEndSignalOf({ kind: 'opened', lineageId: 'lin-1', path: FILE, via })).toEqual({ vaultId: 'lin-1', path: null, cause: 'password-change' });
    }
  });

  it('keeps trust when the vault opened with the password it had', () => {
    expect(trustEndSignalOf({ kind: 'opened', lineageId: 'lin-1', path: FILE, via: 'w-current' })).toBeNull();
    expect(trustEndSignalOf({ kind: 'opened', lineageId: 'lin-1', path: FILE, via: null })).toBeNull();
  });

  it('ends trust of the vault at that file when an old password is refused', () => {
    expect(trustEndSignalOf({ kind: 'open-refused', path: FILE, code: 'VAULT_PASSWORD_CHANGED_ELSEWHERE' })).toEqual({ vaultId: null, path: FILE, cause: 'password-change' });
  });
});

describe('a vault that belongs to another account', () => {
  it('ends trust of the vault at that file when the unlock is refused', () => {
    expect(trustEndSignalOf({ kind: 'open-refused', path: FILE, code: 'VAULT_NOT_OWNER' })).toEqual({ vaultId: null, path: FILE, cause: 'lost-rights' });
  });

  it('ends trust when the open vault locks because it is not this account\'s', () => {
    const displaced = (reason: string) => ({ event: 'vault:session-displaced', payload: { lineageId: 'lin-1', reason } });
    expect(fromEvent(displaced('not_owner'))).toEqual({ vaultId: 'lin-1', path: null, cause: 'lost-rights' });
    for (const reason of ['takeover', 'plan_limit', 'device_cap', 'update_required', 'owner_claim', 'superseded', 'reconnect_unanswered', 'yielded']) {
      expect(fromEvent(displaced(reason))).toBeNull();
    }
    expect(fromEvent({ event: 'vault:session-displaced', payload: { lineageId: 7, reason: 'not_owner' } })).toBeNull();
  });

  it('keeps trust for any other refused unlock or event', () => {
    for (const code of ['VAULT_OPEN_ELSEWHERE', 'VAULT_SIGN_IN_REQUIRED', 'VAULT_UPDATE_REQUIRED', 'VAULT_FILE_UNREADABLE', '', 'toString', 'constructor']) {
      expect(trustEndSignalOf({ kind: 'open-refused', path: FILE, code })).toBeNull();
    }
    expect(fromEvent({ event: 'sync:notice', payload: { lineageId: 'lin-1', pauseReason: 'epoch-newer', reason: 'not_owner', prompts: [] } })).toBeNull();
  });
});
