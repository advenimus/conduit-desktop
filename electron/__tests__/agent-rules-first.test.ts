// main.ts settles what agents may do before a saved chat can carry on or a scheduled chat can run.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const main = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../main.ts'), 'utf8');

function onlyCall(call: string): number {
  const found = [...main.matchAll(new RegExp(`^  ${call}\\(`, 'gm'))];
  expect(found, call).toHaveLength(1);
  expect(main.split(`${call.replace('await ', '')}(`), `other calls of ${call}`).toHaveLength(2);
  return found[0].index;
}

it('waits for the check of the agent settings before it opens chats and starts the scheduler', () => {
  const ready = main.indexOf('app.whenReady().then(async () => {');
  const checked = onlyCall('await checkAgentRules');
  expect(ready).toBeGreaterThan(0);
  expect(checked).toBeGreaterThan(ready);
  expect(checked).toBeLessThan(onlyCall('registerIpcHandlers'));
  expect(checked).toBeLessThan(onlyCall('startAppScheduler'));
});
