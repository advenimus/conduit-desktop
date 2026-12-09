import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const RELAY_DIR = fileURLToPath(new URL('../..', import.meta.url));
const PORT_PATTERN = /"port":(\d+)/;

describe('the relay run as the image runs it', () => {
  it('starts from its own source with plain Node and answers health', async () => {
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/main.ts'], {
      cwd: RELAY_DIR,
      env: { PATH: process.env.PATH, APPWRITE_ENDPOINT: 'http://127.0.0.1:1/v1', APPWRITE_PROJECT_ID: 'p', RELAY_HOST: '127.0.0.1', RELAY_PORT: '0' },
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
  }, 20_000);
});
