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
});
