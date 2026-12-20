// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getChatInstructions } from '../instructions.js';

describe("a chat agent's instructions", () => {
  it("say the agent works inside Conduit with Conduit's tools, and carry the usage guidelines", () => {
    const text = getChatInstructions();
    expect(text).toMatch(/inside Conduit/);
    expect(text).toMatch(/only Conduit's tools/);
    expect(text).toContain('ALWAYS call connection_list FIRST');
  });

  it('say where a memory lands, and that a team vault save may stay in the memory home', () => {
    const text = getChatInstructions();
    expect(text).toMatch(/about the user go to their memory home/);
    expect(text).toMatch(/name the vault when the chat reaches several/);
    expect(text).toMatch(/team did not get it/);
  });
});
