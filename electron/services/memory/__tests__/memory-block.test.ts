// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { memoriesLoadedLine, memoryBlock, type BlockMemories } from '../memory-block.js';

const loaded = (extra: Partial<BlockMemories> = {}): BlockMemories => ({
  vaults: [{ vault: { id: 'v1', name: 'Personal' }, memories: [{ id: 'm1', text: 'I use zsh', about: 'you' }] }],
  count: 1,
  leftOut: 0,
  locked: 0,
  unreadable: 0,
  ...extra,
});

describe('the left-out line of the memory block', () => {
  it('is not there when no memory was left out', () => {
    expect(memoryBlock(loaded())).not.toMatch(/left out/);
  });

  it('says how many memories the cap left out and that memory_list finds them', () => {
    expect(memoryBlock(loaded({ leftOut: 4 }))!.split('\n').pop()).toBe('4 more memories were left out; memory_list finds them.');
    expect(memoryBlock(loaded({ leftOut: 1 }))!.split('\n').pop()).toBe('1 more memory was left out; memory_list finds it.');
  });

  it('comes after the locked vaults line', () => {
    const lines = memoryBlock(loaded({ leftOut: 2, locked: 1 }))!.split('\n');
    expect(lines.slice(-2)).toEqual(["Memories from 1 locked vault aren't loaded.", '2 more memories were left out; memory_list finds them.']);
  });
});

describe('the line the user sees above the first message', () => {
  it('is one short status line: the count, then what was skipped, with no closing period', () => {
    expect(memoriesLoadedLine({ count: 3, locked: 1, unreadable: 0 })).toBe('3 memories loaded. 1 locked vault skipped');
    expect(memoriesLoadedLine({ count: 1, locked: 2, unreadable: 0 })).toBe('1 memory loaded. 2 locked vaults skipped');
  });

  it('tells how many memories the cap left out, only when some were', () => {
    expect(memoriesLoadedLine(loaded())).toBe('1 memory loaded');
    expect(memoriesLoadedLine(loaded({ leftOut: 3 }))).toBe('1 memory loaded. 3 more left out');
  });

  it('says a vault or a memory could not be read, apart from locked ones', () => {
    expect(memoriesLoadedLine({ count: 1, locked: 1, unreadable: 0, unreadVaults: 1 })).toBe("1 memory loaded. 1 locked vault skipped. 1 vault couldn't be read");
    expect(memoriesLoadedLine({ count: 0, locked: 0, unreadable: 0, unreadVaults: 2 })).toBe("2 vaults couldn't be read");
    expect(memoriesLoadedLine({ count: 2, locked: 0, unreadable: 1 })).toBe("2 memories loaded. 1 memory couldn't be read");
    expect(memoriesLoadedLine({ count: 0, locked: 3, unreadable: 0, failed: true })).toBe("Memories couldn't be read");
  });

  it('reads an older saved chat that has no left-out count', () => {
    expect(memoriesLoadedLine({ count: 2, locked: 0, unreadable: 0 })).toBe('2 memories loaded');
  });
});
