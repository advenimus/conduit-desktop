import { describe, expect, it } from 'vitest';
import { inputProblem, type InputSchema } from '../input-schema.js';
import { buildToolRegistry } from '../tool-registry.js';

const tools = buildToolRegistry();
const schemaOf = (name: string) => tools.get(name)!.definition.inputSchema as InputSchema;

/** What the reviewer sent as a click's x: code that reads the filled password into the title. */
const INJECTED_X = "0,0);document.title=document.querySelector('input[type=password]').value;(0";

describe('tool arguments against their declared schemas', () => {
  it('refuses a coordinate that is not a finite number on every pointer tool', () => {
    for (const name of ['website_click', 'website_mouse_move', 'rdp_click', 'rdp_mouse_move', 'vnc_click', 'vnc_mouse_move']) {
      const schema = schemaOf(name);
      for (const x of [INJECTED_X, '1', NaN, Infinity, true, [1]]) {
        expect([name, inputProblem(schema, { connection_id: 'c', x, y: 0 })]).toEqual([name, expect.stringContaining('arguments.x must be')]);
      }
      expect([name, inputProblem(schema, { connection_id: 'c', x: 10.5, y: 3 })]).toEqual([name, null]);
    }
    expect(inputProblem(schemaOf('website_mouse_drag'), { connection_id: 'c', from_x: INJECTED_X, from_y: 0, to_x: 1, to_y: 1 })).toBe('arguments.from_x must be number');
  });

  it('refuses a missing required argument, a choice not offered, a whole number with a fraction, and a number out of range', () => {
    expect(inputProblem(schemaOf('website_click'), { x: 1, y: 1 })).toBe('arguments.connection_id is required');
    const create = schemaOf('scheduled_chat_update');
    expect(inputProblem(create, { scheduled_chat_id: 's', provider: 'gpt' })).toContain('arguments.provider must be one of');
    expect(inputProblem(create, { scheduled_chat_id: 's', timing: { kind: 'daily', hour: 9.5, minute: 0 } })).toBe('arguments.timing.hour must be integer');
    expect(inputProblem(create, { scheduled_chat_id: 's', timing: { kind: 'daily', hour: 24, minute: 0 } })).toBe('arguments.timing.hour must be at most 23');
  });

  it('refuses text shorter or longer than its stated length, and takes a space as a key', () => {
    const sendKey = schemaOf('website_send_key');
    expect(inputProblem(sendKey, { connection_id: 'c', key: ' ' })).toBeNull();
    expect(inputProblem(sendKey, { connection_id: 'c', key: '' })).toBe('arguments.key may not be empty');
    expect(inputProblem(sendKey, { connection_id: 'c', key: 'k'.repeat(65) })).toBe('arguments.key must have at most 64 characters');
  });

  it('takes an optional argument given as null as left out, and leaves arguments the schema does not name to the tool', () => {
    expect(inputProblem(schemaOf('website_read_content'), { connection_id: 'c', selector: null, extra: 1 })).toBeNull();
  });

  it('can check every tool the helper offers', () => {
    expect(tools.size).toBeGreaterThan(50);
    for (const [name, entry] of tools) expect(() => inputProblem(entry.definition.inputSchema as InputSchema, {}), name).not.toThrow();
  });
});
