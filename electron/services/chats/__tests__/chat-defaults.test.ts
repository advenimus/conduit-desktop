import { describe, expect, it } from 'vitest';
import {
  NO_CHAT_DEFAULTS,
  defaultEffortFor,
  readChatDefaults,
  startingChoice,
  withDefaultEffort,
  withDefaultModel,
  withDefaultProvider,
} from '../chat-defaults.js';

describe('what a new chat starts on', () => {
  it('is the provider defaults while nothing is set, as before these settings', () => {
    expect(readChatDefaults(undefined)).toEqual(NO_CHAT_DEFAULTS);
    expect(startingChoice(NO_CHAT_DEFAULTS, 'claude')).toEqual({ model: null, effort: null });
    expect(startingChoice(NO_CHAT_DEFAULTS, 'codex')).toEqual({ model: null, effort: null });
    expect(NO_CHAT_DEFAULTS.provider).toBeNull();
  });

  it('keeps a model per provider and an effort per model', () => {
    let d = withDefaultProvider(NO_CHAT_DEFAULTS, 'codex');
    d = withDefaultModel(d, 'claude', 'opus');
    d = withDefaultEffort(d, 'claude', 'opus', 'max');
    d = withDefaultEffort(d, 'claude', 'sonnet', 'low');
    d = withDefaultEffort(d, 'codex', null, 'high');
    expect(d.provider).toBe('codex');
    expect(startingChoice(d, 'claude')).toEqual({ model: 'opus', effort: 'max' });
    expect(defaultEffortFor(d, 'claude', 'sonnet')).toBe('low');
    expect(defaultEffortFor(d, 'claude', 'haiku')).toBeNull();
    expect(startingChoice(d, 'codex')).toEqual({ model: null, effort: 'high' });
  });

  it('clears an effort back to the default without touching another model', () => {
    let d = withDefaultEffort(NO_CHAT_DEFAULTS, 'claude', 'opus', 'max');
    d = withDefaultEffort(d, 'claude', 'sonnet', 'low');
    d = withDefaultEffort(d, 'claude', 'opus', null);
    expect(d.efforts.claude).toEqual({ sonnet: 'low' });
  });

  it('survives being saved and read back', () => {
    const d = withDefaultEffort(withDefaultModel(withDefaultProvider(NO_CHAT_DEFAULTS, 'claude'), 'codex', 'gpt-6-luna'), 'codex', 'gpt-6-luna', 'xhigh');
    expect(readChatDefaults(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });

  it('reads anything unknown as unset: a provider, a model no longer offered, a level that is not one', () => {
    const read = readChatDefaults({
      provider: 'gemini',
      models: { claude: 'claude-9', codex: 42 },
      efforts: { claude: { opus: 'turbo', sonnet: 'high', 'claude-9': 'low' }, codex: 'max' },
    });
    expect(read).toEqual({ provider: null, models: { claude: null, codex: null }, efforts: { claude: { sonnet: 'high' }, codex: {} } });
    expect(readChatDefaults([])).toEqual(NO_CHAT_DEFAULTS);
  });
});
