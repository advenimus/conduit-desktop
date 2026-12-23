// @vitest-environment node
// What the model button's menu offers a started chat, on either provider.
import { describe, expect, it } from 'vitest';
import { applyChatEvents, newTranscript, type ChatEvent, type ChatProvider } from '../chat-events.js';
import { chatMenu } from '../chat-model-menu.js';

const started = (provider: ChatProvider, events: ChatEvent[]) => applyChatEvents(newTranscript(provider), [...events, { type: 'user_message', text: 'hi' }, { type: 'turn_ended', outcome: 'done' }]);

describe('the model menu of a started chat', () => {
  it("lists a Codex chat's models to switch to, with no note that it keeps its model", () => {
    const t = started('codex', [{ type: 'conversation', id: 'thread-1', model: 'gpt-6-luna' }]);
    const own = chatMenu(t, { started: true }).groups[0];
    expect(own.rows.map((r) => r.value)).toEqual(['gpt-6-luna', 'gpt-6.1-sol']);
    expect(own.rows.every((r) => !r.disabled)).toBe(true);
    expect(own.checked).toBe('gpt-6-luna');
    expect(own.note ?? null).toBeNull();
  });

  it("lists the models Codex named when it listed them", () => {
    const choices = [{ value: 'gpt-7', label: 'GPT-7', description: 'Newest' }, { value: 'gpt-6-luna', label: 'GPT-6 Luna' }];
    const t = started('codex', [{ type: 'conversation', id: 'thread-1', model: 'gpt-6-luna' }, { type: 'model', current: 'gpt-6-luna', choices }]);
    const own = chatMenu(t, { started: true }).groups[0];
    expect(own.rows.map((r) => [r.value, r.label])).toEqual([['gpt-7', 'GPT-7'], ['gpt-6-luna', 'GPT-6 Luna']]);
  });

  it("keeps a Codex chat on Codex's default listed while it runs on it", () => {
    const t = started('codex', [{ type: 'conversation', id: 'thread-1', model: null }]);
    const own = chatMenu(t, { started: true }).groups[0];
    expect(own.rows.map((r) => r.value)).toEqual([null, 'gpt-6-luna', 'gpt-6.1-sol']);
    expect(own.checked).toBeNull();
  });

  it('switches models while a reply runs: the rows stay on', () => {
    const t = started('codex', [{ type: 'conversation', id: 'thread-1', model: 'gpt-6-luna' }]);
    expect(chatMenu(t, { started: true }).groups[0].rows.every((r) => !r.disabled)).toBe(true);
  });

  it('keeps a started chat on its provider: the other provider is not listed, on either side', () => {
    expect(chatMenu(started('claude', []), { started: true }).groups.map((g) => g.provider)).toEqual(['claude']);
    const codex = started('codex', [{ type: 'conversation', id: 'thread-1', model: null }]);
    expect(chatMenu(codex, { started: true }).groups.map((g) => g.provider)).toEqual(['codex']);
  });

  it('lists both providers before the chat starts, its own first', () => {
    expect(chatMenu(newTranscript('codex'), { started: false }).groups.map((g) => g.provider)).toEqual(['codex', 'claude']);
  });

  it('changes nothing in a chat that no longer runs here', () => {
    const t = applyChatEvents(started('codex', [{ type: 'conversation', id: 'thread-1', model: 'gpt-6-luna' }]), [{ type: 'ended' }]);
    const own = chatMenu(t, { started: true }).groups[0];
    expect(own.rows.every((r) => r.disabled)).toBe(true);
    expect(own.note).toBe('This chat no longer runs here, so its model and effort stay as they were.');
  });
});
