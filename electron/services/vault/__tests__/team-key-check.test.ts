// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { checkedBatches, staleKey } from '../team-key-check.js';

describe('a team vault version check', () => {
  it('recognizes only a confirmed stale key, not unrelated conflicts', () => {
    expect(staleKey({ code: '40001', hint: 'vault_key_stale' })).toBe(true);
    for (const err of [null, undefined, 'offline', {}, { code: '40001' }, { code: '40001', hint: null },
      { code: '42501', hint: 'vault_key_stale' }, { hint: 'vault_key_stale' }]) {
      expect(staleKey(err)).toBe(false);
    }
  });

  it('checks rows arriving during an outstanding read separately, in order', async () => {
    let resolve!: (current: boolean) => void;
    const first = new Promise<boolean>((done) => { resolve = done; });
    const check = vi.fn(async () => false).mockReturnValueOnce(first);
    const applied: string[] = [];
    const failed = vi.fn();
    const receive = checkedBatches<string>(check, (row) => applied.push(row), failed);
    receive('a');
    receive('b');
    await Promise.resolve();
    expect(check).toHaveBeenCalledTimes(1);
    expect(applied).toEqual([]);
    receive('new key');
    await Promise.resolve();
    expect(check).toHaveBeenCalledTimes(1);
    resolve(true);
    await new Promise<void>((done) => setImmediate(done));
    expect(check).toHaveBeenCalledTimes(2);
    expect(applied).toEqual(['a', 'b']);
    expect(failed).not.toHaveBeenCalled();
  });

  it('discards a batch that could not be checked, then checks fresh rows independently', async () => {
    const error = new Error('offline');
    const check = vi.fn(async () => true).mockRejectedValueOnce(error);
    const applied = vi.fn();
    const failed = vi.fn();
    const receive = checkedBatches<string>(check, applied, failed);
    receive('skip');
    await new Promise<void>((done) => setImmediate(done));
    expect(failed).toHaveBeenCalledWith(error);
    expect(applied).not.toHaveBeenCalled();
    receive('fresh');
    await new Promise<void>((done) => setImmediate(done));
    expect(applied.mock.calls).toEqual([['fresh']]);
  });
});
