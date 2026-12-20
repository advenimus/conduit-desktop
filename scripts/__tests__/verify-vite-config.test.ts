// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { resolveConfig } from 'vite';

const { writeViteConfig } = (await import('../verify/lib/app-build.mjs' as string)) as {
  writeViteConfig(run: { runDir: string }, port: number): string;
};

const VERIFY_DIR = path.resolve(import.meta.dirname, '../../.verify');
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("the live harness's renderer server", () => {
  // A merge into the checkout mid-run (a changed tsconfig.json, say) made Vite reload the app's page,
  // which dropped the open pair dialog while the phone went on pairing.
  it('watches no files, so a change to the checkout during a run never reloads the app', async () => {
    // Like a run's folder, inside the checkout, so the config's own `vite` import resolves.
    fs.mkdirSync(VERIFY_DIR, { recursive: true });
    const runDir = fs.mkdtempSync(path.join(VERIFY_DIR, 'vite-config-test-'));
    dirs.push(runDir);
    const config = await resolveConfig({ configFile: writeViteConfig({ runDir }, 55_991), logLevel: 'silent' }, 'serve');
    expect(config.server.watch).toBeNull();
    expect(config.server.port).toBe(55_991);
  });
});
