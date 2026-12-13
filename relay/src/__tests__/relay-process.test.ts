// @vitest-environment node
import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import vector from '../__vectors__/relay-token.json' with { type: 'json' };

const RELAY_DIR = fileURLToPath(new URL('../..', import.meta.url));
const BUILD_DIR = path.join(RELAY_DIR, 'node_modules', '.cache', 'relay-process-test');
const TSC = createRequire(import.meta.url).resolve('typescript/bin/tsc');
const PORT_PATTERN = /"port":(\d+)/;

async function startsAndAnswersHealth(entry: string, execArgv: string[] = []): Promise<void> {
  const child = spawn(process.execPath, [...execArgv, entry], {
    cwd: RELAY_DIR,
    env: { PATH: process.env.PATH, RELAY_TOKEN_PUBLIC_KEY: vector.public_key, RELAY_HOST: '127.0.0.1', RELAY_PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  child.stdout.on('data', (c: Buffer) => (out += c.toString()));
  child.stderr.on('data', (c: Buffer) => (err += c.toString()));
  try {
    const started = Date.now();
    while (!PORT_PATTERN.test(out) && child.exitCode === null && Date.now() - started < 10_000) await new Promise((r) => setTimeout(r, 50));
    expect(err).toBe('');
    const port = PORT_PATTERN.exec(out)?.[1];
    expect(port, `relay output: ${out}`).toBeDefined();
    const res = await fetch(`http://127.0.0.1:${port}/v1/relay/health`);
    expect(res.status).toBe(200);
  } finally {
    child.kill('SIGKILL');
  }
}

describe('the relay run as the image runs it', () => {
  afterAll(() => rmSync(BUILD_DIR, { recursive: true, force: true }));

  it('starts from its own source with plain Node and answers health', async () => {
    await startsAndAnswersHealth('src/main.ts', ['--disable-warning=ExperimentalWarning']);
  }, 20_000);

  it('builds to plain JavaScript that starts without the type stripper', async () => {
    rmSync(BUILD_DIR, { recursive: true, force: true });
    const build = spawnSync(process.execPath, [TSC, '-p', 'tsconfig.build.json', '--outDir', BUILD_DIR], {
      cwd: RELAY_DIR,
      encoding: 'utf8',
    });
    expect(build.stdout + build.stderr).toBe('');
    expect(build.status).toBe(0);
    await startsAndAnswersHealth(path.join(BUILD_DIR, 'main.js'), ['--no-experimental-strip-types']);
  }, 60_000);
});
