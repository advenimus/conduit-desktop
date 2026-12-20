// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  EFFORT_LEVELS,
  defaultEffort,
  effortLabel,
  effortsFor,
  keepsEffort,
  readEffort,
  usableEffort,
} from '../chat-effort.js';
import { CLAUDE_MODEL_CHOICES, CODEX_MODEL_CHOICES } from '../chat-models.js';
import type { ModelChoice } from '../chat-events.js';

describe('the efforts a chat can run at', () => {
  it('lists the levels both providers name, lowest first', () => {
    expect(EFFORT_LEVELS).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
  });

  it("starts a Claude chat on Claude Code's own default and a Codex chat on medium", () => {
    expect(defaultEffort('claude')).toBeNull();
    expect(defaultEffort('codex')).toBe('medium');
  });

  it('names each level for the picker', () => {
    expect(EFFORT_LEVELS.map(effortLabel)).toEqual(['Low', 'Medium', 'High', 'Extra high', 'Max']);
  });

  it('says what a provider does when it cannot change the effort', () => {
    expect(keepsEffort('claude')).toBe('A Claude chat keeps the effort it started with. Start a new chat to use another effort.');
  });
});

describe('the efforts a model accepts', () => {
  const live: ModelChoice[] = [
    { value: 'default', label: 'Default', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
    { value: 'claude-opus-4-6', label: 'Opus 4.6', efforts: ['low', 'medium', 'high', 'max'] },
    { value: 'claude-haiku-4-5-20251001', label: 'Haiku 4.5', efforts: [] },
  ];

  it('offers every level on the Claude models a new chat can pick', () => {
    for (const choice of CLAUDE_MODEL_CHOICES) expect(effortsFor('claude', choice.value, [])).toEqual(EFFORT_LEVELS);
    expect(effortsFor('claude', null, [])).toEqual(EFFORT_LEVELS);
  });

  it('offers every level on the Codex models a new chat can pick', () => {
    for (const choice of CODEX_MODEL_CHOICES) expect(effortsFor('codex', choice.value, [])).toEqual(EFFORT_LEVELS);
    expect(effortsFor('codex', null, [])).toEqual(EFFORT_LEVELS);
  });

  it("takes the levels from the list the chat's own Claude Code gave once it has started", () => {
    expect(effortsFor('claude', 'claude-opus-4-6', live)).toEqual(['low', 'medium', 'high', 'max']);
    expect(effortsFor('claude', 'claude-haiku-4-5-20251001', live)).toEqual([]);
  });

  it("uses the list's own default model when the chat runs on the default", () => {
    expect(effortsFor('claude', null, live)).toEqual(EFFORT_LEVELS);
  });

  it('offers every level for a model the list does not name', () => {
    expect(effortsFor('claude', 'claude-fable-5-9', live)).toEqual(EFFORT_LEVELS);
  });
});

describe('reading an effort from outside', () => {
  it('takes a level the provider offers, and null for the default', () => {
    expect(readEffort('claude', 'high', null)).toBe('high');
    expect(readEffort('codex', 'max', null)).toBe('max');
    expect(readEffort('claude', null, null)).toBeNull();
    expect(readEffort('claude', undefined, null)).toBeNull();
  });

  it.each(['', 'ultra', 'HIGH', 'minimal', 'high ', 5, {}, [], true])('refuses %j', (value) => {
    expect(() => readEffort('codex', value, null)).toThrow('That effort is not offered.');
  });

  it('refuses a level the model does not accept', () => {
    expect(() => readEffort('claude', 'xhigh', 'claude-opus-4-6', [{ value: 'claude-opus-4-6', label: 'Opus 4.6', efforts: ['low', 'medium', 'high', 'max'] }])).toThrow('That effort is not offered.');
  });

  it('refuses every level for a model with none', () => {
    expect(() => readEffort('claude', 'low', 'haiku-old', [{ value: 'haiku-old', label: 'Haiku', efforts: [] }])).toThrow('That effort is not offered.');
    expect(readEffort('claude', null, 'haiku-old', [{ value: 'haiku-old', label: 'Haiku', efforts: [] }])).toBeNull();
  });
});

describe('reading a saved effort', () => {
  it('keeps a known level and reads anything else as the default', () => {
    expect(usableEffort('xhigh')).toBe('xhigh');
    expect(usableEffort('ultra')).toBeNull();
    expect(usableEffort(undefined)).toBeNull();
    expect(usableEffort(null)).toBeNull();
    expect(usableEffort(3)).toBeNull();
  });
});
