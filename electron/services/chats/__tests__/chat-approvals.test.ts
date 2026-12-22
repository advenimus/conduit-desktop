// @vitest-environment node
// Each chat has its own approval mode, and "This asset in this chat" allows that kind of action on one
// asset in one vault for the rest of that chat. Always-ask actions ask in every mode, covered or not.
import { describe, expect, it } from 'vitest';
import { assetKey, ChatApprovals, savedChatMode, savedRules, type ChatCall } from '../chat-approvals.js';
import type { ChatEvent } from '../chat-events.js';

const call = (over: Partial<ChatCall> = {}): ChatCall => ({ toolClass: 'act', vaultId: 'vault-a', assetId: 'entry:web-01', ...over });

function started(mode: 'ask' | 'ask_for_changes' | 'full_auto') {
  const rules = new ChatApprovals(() => true);
  const events: ChatEvent[] = [];
  rules.begin('chat-1', mode, (e) => events.push(e));
  return { rules, events };
}

describe('what each mode asks in a chat', () => {
  it('Ask asks for Look and Act', () => {
    const { rules } = started('ask');
    expect(rules.decide('chat-1', call({ toolClass: 'look' }))).toBe('ask_normal');
    expect(rules.decide('chat-1', call({ toolClass: 'act' }))).toBe('ask_normal');
  });

  it('Ask for changes lets Look run and asks for Act', () => {
    const { rules } = started('ask_for_changes');
    expect(rules.decide('chat-1', call({ toolClass: 'look' }))).toBe('run');
    expect(rules.decide('chat-1', call({ toolClass: 'act' }))).toBe('ask_normal');
  });

  it('Full auto lets Look and Act run', () => {
    const { rules } = started('full_auto');
    expect(rules.decide('chat-1', call({ toolClass: 'look' }))).toBe('run');
    expect(rules.decide('chat-1', call({ toolClass: 'act' }))).toBe('run');
  });

  it('asks always-ask actions in every mode', () => {
    for (const mode of ['ask', 'ask_for_changes', 'full_auto'] as const) {
      expect(started(mode).rules.decide('chat-1', call({ toolClass: 'always-ask' }))).toBe('ask_always');
    }
  });

  it('asks everything in Ask for a chat it was never told about', () => {
    const { rules } = started('full_auto');
    expect(rules.modeOf('chat-2')).toBe('ask');
    expect(rules.decide('chat-2', call({ toolClass: 'look' }))).toBe('ask_normal');
  });

  it('follows a mode change from the next call on, and records each mode in the chat', () => {
    const { rules, events } = started('ask');
    rules.setMode('chat-1', 'full_auto');
    expect(rules.modeOf('chat-1')).toBe('full_auto');
    expect(rules.decide('chat-1', call())).toBe('run');
    expect(events).toEqual([
      { type: 'approval_mode', mode: 'ask' },
      { type: 'approval_mode', mode: 'full_auto' },
    ]);
  });

  it('keeps each chat to its own mode', () => {
    const { rules } = started('full_auto');
    rules.begin('chat-2', 'ask', () => {});
    expect(rules.decide('chat-1', call())).toBe('run');
    expect(rules.decide('chat-2', call())).toBe('ask_normal');
  });

  it('records nothing when the mode is set to the one the chat has', () => {
    const { rules, events } = started('ask');
    rules.setMode('chat-1', 'ask');
    expect(events).toHaveLength(1);
  });

  it('cannot change the mode of a chat it was never told about', () => {
    const rules = new ChatApprovals();
    expect(() => rules.setMode('chat-9', 'full_auto')).toThrow('This chat is not open.');
    expect(rules.modeOf('chat-9')).toBe('ask');
  });

  it('forgets a chat that ended: it asks everything again', () => {
    const { rules } = started('full_auto');
    rules.end('chat-1');
    expect(rules.decide('chat-1', call({ toolClass: 'look' }))).toBe('ask_normal');
  });
});

describe('Full auto while it is locked', () => {
  const FULL_AUTO_LOCKED = 'Full auto is locked. Allow it in Settings, Chats and agents.';

  it('is refused for a chat that is told of no setting, which keeps the mode it has', () => {
    const rules = new ChatApprovals();
    rules.begin('chat-1', 'ask', () => {});
    expect(() => rules.setMode('chat-1', 'full_auto')).toThrow(FULL_AUTO_LOCKED);
    expect(rules.modeOf('chat-1')).toBe('ask');
    rules.setMode('chat-1', 'ask_for_changes');
    expect(rules.modeOf('chat-1')).toBe('ask_for_changes');
  });

  it('starts and is recorded as Ask for changes, and does not become Full auto by itself once it is allowed', () => {
    let allowed = false;
    const rules = new ChatApprovals(() => allowed);
    const events: ChatEvent[] = [];
    rules.begin('chat-1', 'full_auto', (e) => events.push(e));
    expect(events).toEqual([{ type: 'approval_mode', mode: 'ask_for_changes' }]);
    allowed = true;
    expect(rules.modeOf('chat-1')).toBe('ask_for_changes');
  });

  it('can be left for Ask for changes, which is then recorded', () => {
    let allowed = true;
    const rules = new ChatApprovals(() => allowed);
    const events: ChatEvent[] = [];
    rules.begin('chat-1', 'full_auto', (e) => events.push(e));
    allowed = false;
    rules.setMode('chat-1', 'ask_for_changes');
    expect(events.at(-1)).toEqual({ type: 'approval_mode', mode: 'ask_for_changes' });
  });
});

describe('"This asset in this chat"', () => {
  const allowAct = { vaultId: 'vault-a', assetId: 'entry:web-01', toolClass: 'act' as const };

  it('lets an allowed Act on that asset run from then on, and records what it covers', () => {
    const { rules, events } = started('ask');
    rules.allowAsset('chat-1', allowAct);
    expect(rules.decide('chat-1', call())).toBe('run');
    expect(events.at(-1)).toEqual({ type: 'asset_allowed', vault_id: 'vault-a', asset_id: 'entry:web-01', tool_class: 'act' });
  });

  it('covers a Look on the asset once Act on it is allowed', () => {
    const { rules } = started('ask');
    rules.allowAsset('chat-1', allowAct);
    expect(rules.decide('chat-1', call({ toolClass: 'look' }))).toBe('run');
  });

  it('allowing a Look on the asset does not allow Act on it', () => {
    const { rules } = started('ask');
    rules.allowAsset('chat-1', { ...allowAct, toolClass: 'look' });
    expect(rules.decide('chat-1', call({ toolClass: 'look' }))).toBe('run');
    expect(rules.decide('chat-1', call({ toolClass: 'act' }))).toBe('ask_normal');
  });

  it('does not cover another asset', () => {
    const { rules } = started('ask');
    rules.allowAsset('chat-1', allowAct);
    expect(rules.decide('chat-1', call({ assetId: 'entry:db-01' }))).toBe('ask_normal');
  });

  it('does not cover a call that names no asset', () => {
    const { rules } = started('ask');
    rules.allowAsset('chat-1', allowAct);
    expect(rules.decide('chat-1', call({ assetId: null }))).toBe('ask_normal');
  });

  it('does not cover the same asset id in another vault', () => {
    const { rules } = started('ask');
    rules.allowAsset('chat-1', allowAct);
    expect(rules.decide('chat-1', call({ vaultId: 'vault-b' }))).toBe('ask_normal');
  });

  it('does not cover another chat', () => {
    const { rules } = started('ask');
    rules.begin('chat-2', 'ask', () => {});
    rules.allowAsset('chat-1', allowAct);
    expect(rules.decide('chat-2', call())).toBe('ask_normal');
  });

  it('never covers an always-ask action', () => {
    const { rules } = started('ask');
    rules.allowAsset('chat-1', allowAct);
    expect(rules.decide('chat-1', call({ toolClass: 'always-ask' }))).toBe('ask_always');
  });

  it('stays allowed after the mode changes', () => {
    const { rules } = started('ask');
    rules.allowAsset('chat-1', allowAct);
    rules.setMode('chat-1', 'ask_for_changes');
    expect(rules.decide('chat-1', call())).toBe('run');
  });

  it('ends with the chat', () => {
    const { rules } = started('ask');
    rules.allowAsset('chat-1', allowAct);
    rules.end('chat-1');
    rules.begin('chat-1', 'ask', () => {});
    expect(rules.decide('chat-1', call())).toBe('ask_normal');
  });

  it('is refused for a chat it was never told about', () => {
    const rules = new ChatApprovals();
    expect(() => rules.allowAsset('chat-9', allowAct)).toThrow('This chat is not open.');
    expect(rules.decide('chat-9', call())).toBe('ask_normal');
  });

  it('starts again from what a saved chat recorded', () => {
    const rules = new ChatApprovals();
    rules.begin('chat-1', 'ask', () => {}, [allowAct]);
    expect(rules.decide('chat-1', call())).toBe('run');
    expect(rules.decide('chat-1', call({ assetId: 'entry:db-01' }))).toBe('ask_normal');
  });
});

describe('which questions offer "This asset in this chat"', () => {
  const rules = new ChatApprovals();
  it('a normal question about an asset', () => {
    expect(rules.offersAsset(call({ toolClass: 'look' }))).toBe(true);
    expect(rules.offersAsset(call({ toolClass: 'act' }))).toBe(true);
  });

  it('not a question that names no asset', () => {
    expect(rules.offersAsset(call({ assetId: null }))).toBe(false);
  });

  it('not an always-ask question', () => {
    expect(rules.offersAsset(call({ toolClass: 'always-ask' }))).toBe(false);
  });
});

describe('the mode a new chat starts in', () => {
  it('is Ask for changes before any chat picked one', () => {
    expect(savedChatMode(undefined)).toBe('ask_for_changes');
  });

  it('is the mode used last, including Full auto', () => {
    expect(savedChatMode('ask')).toBe('ask');
    expect(savedChatMode('ask_for_changes')).toBe('ask_for_changes');
    expect(savedChatMode('full_auto')).toBe('full_auto');
  });

  it('is Ask when the saved value is not a mode this build knows', () => {
    expect(savedChatMode('yolo')).toBe('ask');
    expect(savedChatMode(null)).toBe('ask');
  });
});

describe('the rules a saved chat holds', () => {
  it('reads the last mode and every allowed asset from the chat events, in order', () => {
    const events: ChatEvent[] = [
      { type: 'approval_mode', mode: 'ask' },
      { type: 'user_message', text: 'patch web-01' },
      { type: 'asset_allowed', vault_id: 'vault-a', asset_id: 'entry:web-01', tool_class: 'act' },
      { type: 'approval_mode', mode: 'full_auto' },
      { type: 'asset_allowed', vault_id: 'vault-b', asset_id: 'session:s-2', tool_class: 'look' },
    ];
    expect(savedRules(events)).toEqual({
      mode: 'full_auto',
      passes: [
        { vaultId: 'vault-a', assetId: 'entry:web-01', toolClass: 'act' },
        { vaultId: 'vault-b', assetId: 'session:s-2', toolClass: 'look' },
      ],
    });
  });

  it('has no mode and no assets for a chat saved before chats had modes', () => {
    expect(savedRules([{ type: 'user_message', text: 'hi' }])).toEqual({ mode: null, passes: [] });
  });

  it('skips a recorded answer of a shape this build does not know, and reads an unknown mode as Ask', () => {
    const odd = [
      { type: 'asset_allowed', vault_id: 'vault-a', asset_id: 'entry:web-01', tool_class: 'always-ask' },
      { type: 'asset_allowed', vault_id: '', asset_id: 'entry:web-01', tool_class: 'act' },
      { type: 'asset_allowed', vault_id: 'vault-a', asset_id: 7, tool_class: 'act' },
      { type: 'asset_allowed', vault_id: 'vault-a', asset_id: '', tool_class: 'act' },
      { type: 'asset_allowed', vault_id: 7, asset_id: 'entry:web-01', tool_class: 'act' },
      { type: 'approval_mode', mode: 'yolo' },
    ] as unknown as ChatEvent[];
    expect(savedRules(odd)).toEqual({ mode: 'ask', passes: [] });
  });

  it('reads a recorded mode change that names no mode as Ask', () => {
    expect(savedRules([{ type: 'approval_mode', mode: 'full_auto' }, { type: 'approval_mode' }] as unknown as ChatEvent[]).mode).toBe('ask');
  });
});

describe('an asset by name', () => {
  it('is its entry, or its session when it was opened to no entry', () => {
    expect(assetKey({ entryId: 'e-1' })).toBe('entry:e-1');
    expect(assetKey({ sessionId: 's-1' })).toBe('session:s-1');
  });
});
