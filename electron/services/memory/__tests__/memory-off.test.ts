// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MEMORY_OFF_LINE, memoryRefusal, savedMemoryOff } from '../memory-off.js';
import { MEMORY_OFF_CODE, MEMORY_OFF_REFUSAL, MEMORY_OFF_TAG } from '../memory-switch.js';
import type { ChatEvent } from '../../chats/chat-events.js';

describe('the words of a chat with memory off', () => {
  it('are pinned, as the agent and the user read them', () => {
    expect(MEMORY_OFF_LINE).toBe('Context from Conduit: memory is off in this chat.');
    expect(MEMORY_OFF_REFUSAL).toBe('Memory is off in this chat.');
    expect(MEMORY_OFF_CODE).toBe('MEMORY_OFF');
    expect(MEMORY_OFF_TAG).toBe('Memory off');
  });
});

describe('who may use memory tools', () => {
  it('a Conduit chat with memory on may', () => {
    expect(memoryRefusal({ conduitChat: true, memoryOff: false })).toBeNull();
  });

  it('a Conduit chat with memory off is refused as memory off', () => {
    expect(memoryRefusal({ conduitChat: true, memoryOff: true })).toEqual({ code: 'MEMORY_OFF', message: 'Memory is off in this chat.' });
  });

  it('anything but a Conduit chat is refused as chats only, whatever its memory choice', () => {
    const chatsOnly = { code: 'CONDUIT_CHATS_ONLY', message: 'Memory works in Conduit chats only.' };
    expect(memoryRefusal({ conduitChat: false, memoryOff: false })).toEqual(chatsOnly);
    expect(memoryRefusal({ conduitChat: false, memoryOff: true })).toEqual(chatsOnly);
  });
});

describe('the memory choice a saved chat holds', () => {
  const events = (...types: string[]) => types.map((type) => ({ type }) as ChatEvent);

  it('is off when the chat recorded it, wherever in the chat', () => {
    expect(savedMemoryOff(events('memory_off', 'user_message'))).toBe(true);
    expect(savedMemoryOff(events('user_message', 'turn_ended', 'memory_off'))).toBe(true);
  });

  it('is on for a chat that never recorded it, and for one with no events', () => {
    expect(savedMemoryOff(events('user_message', 'memories_loaded', 'vault_reach'))).toBe(false);
    expect(savedMemoryOff([])).toBe(false);
  });
});
