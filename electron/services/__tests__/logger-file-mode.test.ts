// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logger-'));
vi.mock('electron', () => ({ app: { isPackaged: true, getPath: () => path.join(dir, 'logs'), getVersion: () => '0.0.0' } }));

const { logger } = await import('../logger.js');

afterEach(() => {
  logger.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('log files', () => {
  it('only the user can read them', async () => {
    const file = await logger.init();
    expect(file).not.toBeNull();
    expect(fs.statSync(file!).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.join(dir, 'logs')).mode & 0o777).toBe(0o700);
  });

  it('logs and the folder already on disk become owner-only too', async () => {
    const logs = path.join(dir, 'logs');
    fs.mkdirSync(logs, { recursive: true, mode: 0o755 });
    fs.chmodSync(logs, 0o755);
    const kept = path.join(logs, 'conduit-earlier.log');
    fs.writeFileSync(kept, 'earlier session\n', { mode: 0o644 });
    fs.chmodSync(kept, 0o644);

    await logger.init();

    expect(fs.statSync(kept).mode & 0o777).toBe(0o600);
    expect(fs.statSync(logs).mode & 0o777).toBe(0o700);
  });
});
