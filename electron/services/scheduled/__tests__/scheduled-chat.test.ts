import { describe, expect, it } from 'vitest';
import { INSTRUCTIONS_MAX, readScheduledChat, scheduledInput, type ScheduledChat } from '../scheduled-chat.js';

const NOW = 1_800_000_000_000;
const openVaults: Record<string, string> = { 'v-home': 'Home' };
const nameOf = (id: string) => openVaults[id] ?? null;

const input = {
  name: 'Daily backup check',
  instructions: 'Check last night’s backups on nas-01.',
  provider: 'claude',
  model: null,
  effort: null,
  approvalMode: 'ask',
  reach: ['v-home'],
  timing: { kind: 'daily', hour: 9, minute: 0 },
};

describe('scheduledInput', () => {
  it('reads what the window sends for a new scheduled chat', () => {
    expect(scheduledInput(input, nameOf, NOW, true)).toEqual({
      name: 'Daily backup check',
      instructions: 'Check last night’s backups on nas-01.',
      provider: 'claude',
      model: null,
      effort: null,
      approvalMode: 'ask',
      reach: { kind: 'chosen', vaults: [{ id: 'v-home', name: 'Home' }] },
      memoryOff: false,
      timing: { kind: 'daily', hour: 9, minute: 0 },
    });
  });

  it('reads the memory off choice, which is off unless the window sends true', () => {
    expect(scheduledInput({ ...input, memoryOff: true }, nameOf, NOW, true).memoryOff).toBe(true);
    expect(scheduledInput({ ...input, memoryOff: false }, nameOf, NOW, true).memoryOff).toBe(false);
    expect(() => scheduledInput({ ...input, memoryOff: 'yes' }, nameOf, NOW, true)).toThrow('Say whether the scheduled chat runs with memory off.');
  });

  it('reads all open vaults and a model', () => {
    const read = scheduledInput({ ...input, reach: 'all', model: 'opus' }, nameOf, NOW, true);
    expect([read.reach, read.model]).toEqual([{ kind: 'all' }, 'opus']);
  });

  it('counts every so many hours from now, whatever start the window sent', () => {
    expect(scheduledInput({ ...input, timing: { kind: 'hours', every: 6, from: 5 } }, nameOf, NOW, true).timing).toEqual({ kind: 'hours', every: 6, from: NOW });
    expect(scheduledInput({ ...input, timing: { kind: 'hours', every: 6 } }, nameOf, NOW, true).timing).toEqual({ kind: 'hours', every: 6, from: NOW });
  });

  it('trims the name and keeps the instructions as written', () => {
    const read = scheduledInput({ ...input, name: '  Report  ', instructions: '  line 1\nline 2  ' }, nameOf, NOW, true);
    expect([read.name, read.instructions]).toEqual(['Report', '  line 1\nline 2  ']);
  });

  it.each([
    [{ name: '  ' }, 'Name the scheduled chat.'],
    [{ name: 'x'.repeat(81) }, 'The name is longer than 80 characters.'],
    [{ name: 3 }, 'Name the scheduled chat.'],
    [{ instructions: ' \n ' }, 'Say what the scheduled chat should do.'],
    [{ instructions: 4 }, 'Say what the scheduled chat should do.'],
    [{ instructions: 'x'.repeat(INSTRUCTIONS_MAX + 1) }, `The instructions are longer than ${INSTRUCTIONS_MAX} characters.`],
    [{ provider: 'gpt' }, 'Unknown chat provider.'],
    [{ approvalMode: 'yolo' }, 'That is not an approval mode.'],
    [{ approvalMode: undefined }, 'That is not an approval mode.'],
    [{ reach: ['v-gone'] }, 'That vault is not open.'],
    [{ reach: [] }, 'Choose at least one vault, or All open vaults.'],
    [{ timing: { kind: 'daily', hour: 25, minute: 0 } }, 'Say when the scheduled chat runs.'],
    [{ model: '' }, 'No model was named.'],
  ])('refuses %j', (change, message) => {
    expect(() => scheduledInput({ ...input, ...change }, nameOf, NOW, true)).toThrow(message);
  });

  it('takes a name, instructions and model right at their longest', () => {
    const longest = { name: 'n'.repeat(80), instructions: 'i'.repeat(INSTRUCTIONS_MAX), model: 'm'.repeat(100) };
    expect(scheduledInput({ ...input, ...longest }, nameOf, NOW, true)).toMatchObject(longest);
  });

  it.each([
    [{ model: 'm'.repeat(101) }],
    [{ model: '   ' }],
    [{ model: 7 }],
  ])('refuses the model %j', (change) => {
    expect(() => scheduledInput({ ...input, ...change }, nameOf, NOW, true)).toThrow('No model was named.');
  });

  it('reads the effort of a scheduled chat, and the default when none is named', () => {
    expect(scheduledInput({ ...input, effort: 'high' }, nameOf, NOW, true).effort).toBe('high');
    expect(scheduledInput({ ...input, provider: 'codex', effort: 'max' }, nameOf, NOW, true).effort).toBe('max');
    const { effort: _none, ...without } = input;
    expect(scheduledInput(without, nameOf, NOW, true).effort).toBeNull();
  });

  it.each(['', 'ultra', 'HIGH', 5, {}])('refuses the effort %j', (effort) => {
    expect(() => scheduledInput({ ...input, effort }, nameOf, NOW, true)).toThrow('That effort is not offered.');
  });

  it('refuses a request that is not an object', () => {
    expect(() => scheduledInput(null, nameOf, NOW, true)).toThrow('Name the scheduled chat.');
  });
});

const saved: ScheduledChat = {
  id: 'f3b0c442-98fc-4c1c-b9e4-8f2d7a1e0c11',
  ownerId: 'user-1',
  name: 'Daily backup check',
  instructions: 'Check the backups.',
  provider: 'codex',
  model: null,
  effort: null,
  approvalMode: 'full_auto',
  reach: { kind: 'chosen', vaults: [{ id: 'v-home', name: 'Home' }] },
  memoryOff: false,
  timing: { kind: 'weekly', weekday: 1, hour: 7, minute: 30 },
  paused: false,
  createdAt: NOW,
  since: NOW,
  lastRunChatId: null,
};

describe('readScheduledChat', () => {
  it('reads a scheduled chat as it was saved', () => {
    expect(readScheduledChat(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    const ran = { ...saved, ownerId: null, paused: true, lastRunChatId: '2a1b2c3d-1111-4222-8333-444455556666', model: 'gpt-5' };
    expect(readScheduledChat(ran)).toEqual(ran);
  });

  it('keeps the memory off choice, and reads one saved before the choice existed as memory on', () => {
    const off = { ...saved, memoryOff: true };
    expect(readScheduledChat(JSON.parse(JSON.stringify(off)))).toEqual(off);
    const { memoryOff: _left, ...older } = saved;
    expect(readScheduledChat(older)).toEqual(saved);
    expect(readScheduledChat({ ...saved, memoryOff: 'yes' })).toBeNull();
  });

  it.each([
    ['id', 'not an id'],
    ['ownerId', 7],
    ['name', ''],
    ['instructions', ''],
    ['provider', 'gpt'],
    ['model', 3],
    ['approvalMode', 'yolo'],
    ['timing', { kind: 'daily' }],
    ['paused', 'no'],
    ['createdAt', -1],
    ['since', 'later'],
    ['lastRunChatId', 'x'],
    ['name', 'n'.repeat(81)],
    ['name', 4],
    ['instructions', 'i'.repeat(INSTRUCTIONS_MAX + 1)],
    ['instructions', 4],
    ['createdAt', 1.5],
    ['createdAt', '1'],
    ['since', -1],
    ['since', Number.MAX_SAFE_INTEGER + 2],
  ])('skips one whose %s is damaged', (field, value) => {
    expect(readScheduledChat({ ...saved, [field]: value })).toBeNull();
  });

  it('reads names and instructions right at their longest, and a start at time zero', () => {
    const longest = { ...saved, name: 'n'.repeat(80), instructions: 'i'.repeat(INSTRUCTIONS_MAX), createdAt: 0, since: 0 };
    expect(readScheduledChat(longest)).toEqual(longest);
  });

  it('reads the effort it was saved with, and the default for one saved before efforts or with an effort it does not know', () => {
    expect(readScheduledChat({ ...saved, effort: 'xhigh' })?.effort).toBe('xhigh');
    const { effort: _none, ...older } = saved;
    expect(readScheduledChat(older)?.effort).toBeNull();
    expect(readScheduledChat({ ...saved, effort: 'ultra' })?.effort).toBeNull();
  });

  it('reads a damaged reach as no vault, never more', () => {
    expect(readScheduledChat({ ...saved, reach: { kind: 'everything' } })?.reach).toEqual({ kind: 'chosen', vaults: [] });
  });

  it('skips what is not an object', () => {
    expect(readScheduledChat(null)).toBeNull();
    expect(readScheduledChat('x')).toBeNull();
  });
});
