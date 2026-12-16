// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConduitClient } from '../ipc-client.js';
import { inputProblem, type InputSchema } from '../input-schema.js';
import { buildToolRegistry } from '../tool-registry.js';
import { fillRequired, startStandInApp, TOOL_ARGS, type StandInApp } from './tool-call-fixtures.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// Loaded by path: the MCP build may not compile files from electron/.
const shapes = (await import(path.join(here, '..', '..', '..', 'electron', 'ipc-server', 'request-shapes.ts'))) as
  typeof import('../../../electron/ipc-server/request-shapes.js');

/**
 * Where a tool states no bound, the values probed as "anything goes". Text no id, name, tag, key or
 * setting legitimately outgrows, a list longer than any real one, and numbers far past any screen,
 * timeout or count. Longer caps on free text only bound memory, as the socket's line cap does.
 */
const UNSTATED_TEXT = 512;
const UNSTATED_ITEMS = 1_000;
const UNSTATED_NUMBER = 1e12;

type Probe = { readonly label: string; readonly value: unknown };

const types = (schema: InputSchema): readonly string[] => (schema.type === undefined ? [] : typeof schema.type === 'string' ? [schema.type] : schema.type);

/**
 * Edge values `schema` takes: each choice, each stated bound (or far past it when none), blank
 * text, a fraction, the most items, and each part of an object.
 */
function probes(schema: InputSchema, optional: boolean): Probe[] {
  const out: Probe[] = [];
  const kinds = types(schema);
  if (optional || kinds.includes('null')) out.push({ label: 'null', value: null });
  if (schema.enum) return [...out, ...schema.enum.filter((v) => v !== null).map((value) => ({ label: JSON.stringify(value), value }))];
  if (kinds.includes('number') || kinds.includes('integer')) {
    const min = schema.minimum ?? -UNSTATED_NUMBER;
    const max = schema.maximum ?? UNSTATED_NUMBER;
    out.push({ label: `min ${min}`, value: min }, { label: `max ${max}`, value: max });
    const fraction = Math.min(max, Math.max(min, 0)) + 0.5;
    if (!kinds.includes('integer') && fraction <= max) out.push({ label: 'a fraction', value: fraction });
  }
  if (kinds.includes('boolean')) out.push({ label: 'true', value: true }, { label: 'false', value: false });
  if (kinds.includes('string')) {
    if ((schema.minLength ?? 0) < 1) out.push({ label: 'empty text', value: '' });
    out.push({ label: 'a space', value: ' ' });
    const longest = schema.maxLength ?? UNSTATED_TEXT;
    out.push({ label: `${longest} characters`, value: 'x'.repeat(longest) });
  }
  if (kinds.includes('array') && schema.items) {
    const item = types(schema.items).includes('object') ? fillRequired(schema.items as never) : probes(schema.items, false).at(-1)?.value;
    if ((schema.minItems ?? 0) < 1) out.push({ label: 'no items', value: [] });
    const most = schema.maxItems ?? UNSTATED_ITEMS;
    out.push({ label: `${most} items`, value: Array.from({ length: most }, () => item) });
    for (const p of probes(schema.items, false).filter((p) => p.value !== null)) out.push({ label: `one item: ${p.label}`, value: [p.value] });
  }
  if (kinds.includes('object') && schema.properties) {
    const base = fillRequired(schema as never);
    const required = new Set(schema.required ?? []);
    for (const [name, part] of Object.entries(schema.properties)) {
      for (const p of probes(part, !required.has(name))) out.push({ label: `${name} ${p.label}`, value: { ...base, [name]: p.value } });
    }
  }
  return out;
}

/** Arguments some others only matter with: a purpose is sent only with reveal; a schedule needs its timing. */
const TAKEN_TOGETHER: Record<string, Record<string, unknown>> = {
  credential_read: { reveal: true, purpose: 'check' },
  scheduled_chat_create: { timing: { kind: 'hours', every: 6 } },
};

let app: StandInApp;
beforeAll(async () => { app = await startStandInApp(); });
afterAll(async () => { await app.close(); });

describe('every value a tool says it takes, the app takes', () => {
  it('refuses none of the requests a tool sends for the edge values its input schema allows, and drops none of their fields', async () => {
    const refused: string[] = [];
    for (const [tool, entry] of buildToolRegistry()) {
      const schema = entry.definition.inputSchema as InputSchema;
      const base = { ...fillRequired(entry.definition.inputSchema), ...TOOL_ARGS[tool] };
      const required = new Set(schema.required ?? []);
      for (const [name, property] of Object.entries(schema.properties ?? {})) {
        for (const probe of probes(property, !required.has(name))) {
          const args = { ...base, [name]: probe.value };
          if (inputProblem(schema, args) !== null) continue;
          const client = await ConduitClient.connect();
          app.take();
          await entry.handler(client, args).catch(() => null);
          for (const request of app.take()) {
            const dropped = Object.keys(request.payload).filter((field) => !Object.hasOwn(shapes.REQUEST_SHAPES[request.type] ?? {}, field));
            if (dropped.length > 0) refused.push(`${tool}: ${request.type} drops ${dropped.join(', ')}`);
            const checked = shapes.checkRequest(request);
            if ('refused' in checked) {
              refused.push(`${tool}.${name} = ${probe.label}: ${request.type} ${(checked.refused.payload as { message: string }).message}`);
            }
          }
        }
      }
    }
    expect(refused).toEqual([]);
  }, 120_000);

  it('changes what it sends to the app with every argument it advertises', async () => {
    const unused: string[] = [];
    for (const [tool, entry] of buildToolRegistry()) {
      const schema = entry.definition.inputSchema as InputSchema;
      const base = { ...fillRequired(entry.definition.inputSchema), ...TOOL_ARGS[tool], ...TAKEN_TOGETHER[tool] };
      expect([tool, inputProblem(schema, base)]).toEqual([tool, null]);
      const required = new Set(schema.required ?? []);
      for (const [name, property] of Object.entries(schema.properties ?? {})) {
        const sent = new Set<string>();
        const { [name]: _left, ...without } = base;
        const tries = [base, ...(required.has(name) ? [] : [without]), ...probes(property, false).map((p) => ({ ...base, [name]: p.value }))];
        for (const args of tries.filter((a) => inputProblem(schema, a) === null)) {
          const client = await ConduitClient.connect();
          app.take();
          await entry.handler(client, args).catch(() => null);
          sent.add(JSON.stringify(app.take()));
        }
        if (sent.size < 2) unused.push(`${tool}.${name}`);
      }
    }
    expect(unused).toEqual([]);
  }, 120_000);
});
