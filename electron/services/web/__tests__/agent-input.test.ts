// @vitest-environment node
/** Input the agent sends to a page is known as the agent's only while it is being sent. */
import { describe, expect, it } from 'vitest';
import { isAgentInput, sendAgentInput } from '../agent-input.js';

describe('sendAgentInput', () => {
  it('marks input as the agent\'s while it is sent, and not before or after', () => {
    const seen: boolean[] = [];
    const page = { sendInputEvent: () => { seen.push(isAgentInput()); } };
    expect(isAgentInput()).toBe(false);
    sendAgentInput(page, { type: 'mouseMove', x: 1, y: 1 });
    sendAgentInput(page, { type: 'mouseMove', x: 2, y: 2 });
    expect(seen).toEqual([true, true]);
    expect(isAgentInput()).toBe(false);
  });

  it('stops marking when sending fails', () => {
    const page = { sendInputEvent: () => { throw new Error('page gone'); } };
    expect(() => sendAgentInput(page, { type: 'keyDown', keyCode: 'A' })).toThrow('page gone');
    expect(isAgentInput()).toBe(false);
  });
});
