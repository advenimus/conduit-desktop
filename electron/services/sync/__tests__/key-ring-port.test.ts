// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ringKeysOf } from '../key-ring-port.js';
import { keysFor, ringOf } from './conflicts-fixtures.js';

describe("an open vault's key ring", () => {
  it('gives the current epoch key first, then every older key the ring reaches', () => {
    const now = keysFor('pw2', 'salt-2');
    const before = keysFor('pw', 'salt-1');
    expect(ringKeysOf({ ring: () => ringOf(now, before) })()).toEqual([now.kEpoch, before.kEpoch]);
  });

  it('reads the ring again on each call, and gives no key once the replica is closed', () => {
    let ring = ringOf(keysFor('pw', 'salt-1'));
    const keys = ringKeysOf({ ring: () => ring });
    ring = ringOf(keysFor('pw2', 'salt-2'), keysFor('pw', 'salt-1'));
    expect(keys()).toHaveLength(2);
    expect(ringKeysOf({ ring: () => { throw new Error('replica is closed'); } })()).toEqual([]);
  });
});
