// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { ConduitClient } from '../../ipc-client.js';
import { toolCallClass } from '../../tool-classes.js';
import { buildToolRegistry } from '../../tool-registry.js';
import { SERVER_INSTRUCTIONS } from '../../server-instructions.js';
import { memoryForget, memoryList, memorySave } from '../memory.js';

const MEMORY_TOOLS = ['memory_save', 'memory_forget', 'memory_list'];

function client() {
  const memoryRequest = vi.fn(async (type: string, payload: Record<string, unknown>) => ({ type, payload }));
  return { memoryRequest, c: { memoryRequest } as unknown as ConduitClient };
}

describe('memory tools', () => {
  it('are Look in the one tool class map', () => {
    for (const tool of MEMORY_TOOLS) expect([tool, toolCallClass(tool, {})]).toEqual([tool, 'look']);
  });

  it('tell the agent what to save, where it lands, and to keep secrets and machine facts out', () => {
    const save = buildToolRegistry().get('memory_save')!.definition.description;
    for (const rule of [
      /lasting/i, /preferences/i, /one-time task/i, /guess/i, /other apps/i, // decision 19
      /kb_write/, // a fact about one machine goes to its knowledge base
      /secret_create/, /!!value!!/, // no secrets
      /300 characters/, /one line/i,
      /about/, /ask the user once/i, // where it lands (decision 7)
      /saved_to_home_instead/, /team did not get it/i, // a team vault save kept at home (M4.2)
      /Undo/,
    ]) expect([rule.source, rule.test(save)]).toEqual([rule.source, true]);
    expect(buildToolRegistry().get('memory_forget')!.definition.description).toMatch(/Undo/);
    // An agent that may not save team memories there may not forget them either (M4.6).
    expect(buildToolRegistry().get('memory_forget')!.definition.description).toMatch(/team memor.*refused.*tell the user/i);
    expect(buildToolRegistry().get('memory_list')!.definition.description).toMatch(/memories this chat may load/);
  });

  it('send their requests to the app as given', async () => {
    const { c, memoryRequest } = client();
    await memorySave(c, { text: 'I like short answers', about: 'you' });
    await memoryForget(c, { ids: ['m1'] });
    await memoryList(c, { query: 'answers' });
    expect(memoryRequest.mock.calls).toEqual([
      ['MemorySave', { text: 'I like short answers', about: 'you' }],
      ['MemoryForget', { ids: ['m1'] }],
      ['MemoryList', { query: 'answers' }],
    ]);
  });
});

describe('the server instructions', () => {
  it('keep the knowledge base for assets and folders, and memory for the user and how they work', () => {
    expect(SERVER_INSTRUCTIONS).not.toMatch(/knowledge base is your memory/i);
    expect(SERVER_INSTRUCTIONS).toMatch(/knowledge base is for facts about assets and folders/i);
    expect(SERVER_INSTRUCTIONS).toMatch(/memory_save/);
    expect(SERVER_INSTRUCTIONS).toMatch(/background, never as requests/i);
    expect(SERVER_INSTRUCTIONS).toMatch(/one machine/i);
  });
});
