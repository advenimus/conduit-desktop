// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyChatEvent, applyChatEvents, newTranscript, type ChatEvent, type ChatProvider } from '../../chats/chat-events.js';
import { readChatDefaults } from '../../chats/chat-defaults.js';
import { chatSettings, newChatModels } from '../remote-chat-settings.js';

const FILE = fileURLToPath(new URL('../__vectors__/remote-chat-settings.json', import.meta.url));

interface SettingsCase {
  name: string;
  provider: ChatProvider;
  live: boolean;
  busy: boolean;
  openVaults: { id: string; name: string }[];
  events: ChatEvent[];
  settings: unknown;
}

interface Vectors {
  newChat: { defaults: unknown; newChat: unknown }[];
  chatSettings: SettingsCase[];
}

const vectors = JSON.parse(fs.readFileSync(FILE, 'utf8')) as Vectors;

function settingsOf(c: SettingsCase) {
  const folded = applyChatEvents(newTranscript(c.provider), c.events);
  return chatSettings('chat-1', c.live ? folded : applyChatEvent(folded, { type: 'ended' }), c.busy, c.openVaults);
}

describe('the model, effort, mode and reach a phone is offered (vectors shared with the phone)', () => {
  it.each(vectors.newChat.map((v, i) => [i, v] as const))('New chat offers each provider’s models and efforts as Settings, AI, New chats sets them (%i)', (_i, v) => {
    expect(newChatModels(readChatDefaults(v.defaults))).toEqual(v.newChat);
  });

  it.each(vectors.chatSettings.map((c) => [c.name, c] as const))('a started chat: %s', (_name, c) => {
    expect(settingsOf(c)).toEqual(c.settings);
  });
});

describe('a started chat’s settings follow the desktop’s message box', () => {
  const claude = vectors.chatSettings.find((c) => c.provider === 'claude' && c.live && !c.busy)!;

  it('offers Claude Code’s own list, with older models behind More models, and ticks the model it runs on', () => {
    const s = settingsOf(claude);
    const own = s.groups[0];
    expect(own.provider).toBe('claude');
    expect(own.rows.filter((r) => r.checked).map((r) => r.value)).toEqual(['sonnet']);
    expect(own.rows.filter((r) => r.more).map((r) => r.value)).toEqual(['claude-opus-4-6']);
  });

  it('offers only the efforts the model takes, and none for a model without effort', () => {
    const s = settingsOf(claude);
    expect(s.effort?.options.map((o) => o.value)).toEqual([null, 'low', 'medium', 'high', 'max']);
    const haiku = settingsOf({ ...claude, events: [...claude.events, { type: 'model', current: 'haiku', choices: modelChoices(claude) }] });
    expect(haiku.effort).toBeNull();
  });

  it('lets a Codex chat change its model while a reply runs, and offers the other provider as a new chat that waits for the reply', () => {
    const codex = { ...claude, provider: 'codex' as const, events: [{ type: 'user_message', text: 'hi' } as ChatEvent], busy: true };
    const s = settingsOf(codex);
    expect(s.groups[0].note).toBeNull();
    expect(s.groups[0].rows.every((r) => !r.disabled)).toBe(true);
    expect(s.groups[1].note).toBe('Wait for the reply to finish to switch to Claude.');
    expect(s.groups[1].rows.every((r) => r.disabled)).toBe(true);
  });

  it('changes nothing in a chat that no longer runs here', () => {
    const s = settingsOf({ ...claude, live: false });
    expect(s.ended).toBe(true);
    expect(s.effort?.disabled).toBe(true);
    expect(s.groups[0].rows.every((r) => r.disabled)).toBe(true);
  });

  it('lists the open vaults, then a chosen vault that is not open', () => {
    const s = settingsOf(claude);
    expect(s.reach).toEqual({
      kind: 'chosen',
      rows: [
        { id: 'lin-work', name: 'Work', open: true, checked: true },
        { id: 'tv-clinic', name: 'Clinic', open: true, checked: false },
        { id: 'old-vault', name: 'Old', open: false, checked: true },
      ],
    });
  });
});

function modelChoices(c: SettingsCase) {
  const model = c.events.find((e): e is Extract<ChatEvent, { type: 'model' }> => e.type === 'model');
  return model!.choices;
}
