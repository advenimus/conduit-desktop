// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { PROVIDER_BLOCKS_FOR_MS, RECHECK_GAP_MS, providerBlocks } from '../provider-blocks.js';
import type { BlockingStatus } from '../../ai/providers/provider-block.js';

const READY: BlockingStatus = { judgement: 'tested', signIn: { state: 'signed-in' }, help: null, chatStart: { allowed: true } };
const SIGNED_OUT: BlockingStatus = { ...READY, signIn: { state: 'signed-out' }, help: 'Run codex login.' };
const MISSING: BlockingStatus = { judgement: 'missing', signIn: { state: 'unknown' }, help: 'Install it.', chatStart: { allowed: false, message: 'Not installed.' } };
const NONE = { claude: null, codex: null };

function world(statuses: Record<string, BlockingStatus | Error>) {
  const clock = { now: 0 };
  const changed = vi.fn();
  const check = vi.fn(async (provider: string, signIn: boolean) => {
    const status = statuses[provider];
    if (status instanceof Error) throw status;
    // Without the sign-in, a check reads the install only, as provider-check.ts does.
    return signIn || status.chatStart.allowed === false ? status : { ...status, signIn: { state: 'not-checked' } };
  });
  return { clock, check, changed, statuses, blocks: providerBlocks({ check, now: () => clock.now, changed }) };
}

describe('why New chat on a phone cannot start on a provider yet', () => {
  it('gives the start view’s title for a missing, too old or signed-out program, and nothing for one that is ready', async () => {
    const w = world({ claude: MISSING, codex: SIGNED_OUT });
    expect(await w.blocks(true)).toEqual({ claude: { title: 'Claude Code is not installed' }, codex: { title: 'Codex is not signed in' } });
    const ready = world({ claude: READY, codex: { ...MISSING, judgement: 'too-old' } });
    expect(await ready.blocks(true)).toEqual({ claude: null, codex: { title: 'Codex needs an update' } });
  });

  it('never waits on a check: it answers with the last result, checks the installs in the background, and says when the answer changed', async () => {
    const w = world({ claude: MISSING, codex: READY });
    expect(await w.blocks(false)).toEqual(NONE);
    await vi.waitFor(() => expect(w.changed).toHaveBeenCalledTimes(1));
    expect(await w.blocks(false)).toEqual({ claude: { title: 'Claude Code is not installed' }, codex: null });
    expect(w.check.mock.calls).toEqual([['claude', false], ['codex', false]]);
  });

  it('asks how a program is signed in only on Check again, and a signed-out answer stands until the next one', async () => {
    const w = world({ claude: READY, codex: SIGNED_OUT });
    await w.blocks(false);
    await vi.waitFor(() => expect(w.check).toHaveBeenCalledTimes(2));
    expect(await w.blocks(false)).toEqual(NONE);
    w.clock.now = RECHECK_GAP_MS;
    expect(await w.blocks(true)).toEqual({ claude: null, codex: { title: 'Codex is not signed in' } });
    w.clock.now += PROVIDER_BLOCKS_FOR_MS;
    await w.blocks(false);
    await vi.waitFor(() => expect(w.check).toHaveBeenCalledTimes(6));
    expect(await w.blocks(false)).toEqual({ claude: null, codex: { title: 'Codex is not signed in' } });
    w.statuses.codex = READY;
    w.clock.now += RECHECK_GAP_MS;
    expect(await w.blocks(true)).toEqual(NONE);
  });

  it('checks again once the result is a minute old, and says nothing when the answer is the same', async () => {
    const w = world({ claude: READY, codex: READY });
    await w.blocks(true);
    w.clock.now = PROVIDER_BLOCKS_FOR_MS - 1;
    await w.blocks(false);
    expect(w.check).toHaveBeenCalledTimes(2);
    w.clock.now = PROVIDER_BLOCKS_FOR_MS;
    await w.blocks(false);
    await vi.waitFor(() => expect(w.check).toHaveBeenCalledTimes(4));
    expect(w.changed).not.toHaveBeenCalled();
  });

  it('waits for a fresh check on Check again, and runs the programs once for taps that come together', async () => {
    const w = world({ claude: READY, codex: SIGNED_OUT });
    await w.blocks(true);
    w.statuses.codex = READY;
    w.clock.now = RECHECK_GAP_MS - 1;
    expect(await w.blocks(true)).toEqual({ claude: null, codex: { title: 'Codex is not signed in' } });
    w.clock.now = RECHECK_GAP_MS;
    expect(await w.blocks(true)).toEqual(NONE);
    expect(w.check).toHaveBeenCalledTimes(4);
  });

  it('blocks nothing for a check that could not run', async () => {
    const w = world({ claude: new Error('spawn failed'), codex: SIGNED_OUT });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await w.blocks(true)).toEqual({ claude: null, codex: { title: 'Codex is not signed in' } });
  });
});
