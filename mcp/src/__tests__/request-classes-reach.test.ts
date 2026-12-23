// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConduitClient } from '../ipc-client.js';
import { type InputSchema } from '../input-schema.js';
import { buildToolRegistry } from '../tool-registry.js';
import { TOOL_CLASSES, toolCallClass, type ToolClass } from '../tool-classes.js';
import { fillRequired, startStandInApp, TOOL_ARGS, type StandInApp } from './tool-call-fixtures.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// Loaded by path: the MCP build may not compile files from electron/.
const mainProcess = (await import(path.join(here, '..', '..', '..', 'electron', 'ipc-server', 'request-classes.ts'))) as
  typeof import('../../../electron/ipc-server/request-classes.js');

let app: StandInApp;
beforeAll(async () => { app = await startStandInApp(); });
afterAll(async () => { await app.close(); });

const RANK: Record<ToolClass, number> = { look: 0, act: 1, 'always-ask': 2 };

function strictest(classes: ToolClass[]): ToolClass | null {
  return classes.reduce<ToolClass | null>((top, c) => (top === null || RANK[c] > RANK[top] ? c : top), null);
}

describe('tool classes reach the main process unchanged', () => {
  const registry = buildToolRegistry();

  for (const [tool, entry] of registry) {
    it(`${tool}: the requests it sends carry its class`, async () => {
      const client = await ConduitClient.connect();
      const args = { ...fillRequired(entry.definition.inputSchema as InputSchema), ...TOOL_ARGS[tool] };
      for (const targetIsOwn of [true, false]) {
        app.take();
        await entry.handler(client, args).catch(() => null);
        const received = app.take();
        expect([tool, received.length > 0]).toEqual([tool, true]);
        const facts = { isOwnSession: () => targetIsOwn };
        const classes = received.map((r) => mainProcess.requestClass(r, facts));
        for (const r of received) expect([tool, r.type, mainProcess.requestTool(r.type) !== null]).toEqual([tool, r.type, true]);
        expect([tool, strictest(classes)]).toEqual([tool, toolCallClass(tool, args, { targetIsOwn })]);
      }
    });
  }

  it('covers every tool', () => {
    expect([...registry.keys()].sort()).toEqual(Object.keys(TOOL_CLASSES).sort());
  });

  it('carries a credential read that reveals the value as always-ask', async () => {
    const client = await ConduitClient.connect();
    app.take();
    await registry.get('credential_read')!.handler(client, { credential_id: 'c1', reveal: true, purpose: 'check' });
    expect(app.take().map((r) => mainProcess.requestClass(r, { isOwnSession: () => false }))).toEqual(['always-ask']);
  });
});
