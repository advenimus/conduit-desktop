// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const showOpenDialog = vi.fn();
const uploads: string[] = [];

vi.mock('electron', () => ({ app: { getVersion: () => '0.0.0' }, dialog: { showOpenDialog: (...a: unknown[]) => showOpenDialog(...a) } }));
vi.mock('../logger.js', () => ({ logger: { getLogDirectory: () => null } }));
vi.mock('../state.js', () => ({
  AppState: {
    getInstance: () => ({
      authService: {
        getAuthState: () => ({ isAuthenticated: true, user: { id: 'u1', email: 'u1@example.com' } }),
        getDb: () => ({
          storage: { from: () => ({ upload: async (p: string) => (uploads.push(p), { error: null }) }) },
          from: () => ({ insert: async () => ({ error: null }) }),
        }),
      },
    }),
  },
}));

const { FeedbackService } = await import('../feedback.js');

let dir: string;
let picked: string;
let other: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feedback-'));
  picked = path.join(dir, 'shot.png');
  other = path.join(dir, 'private.png');
  fs.writeFileSync(picked, 'png');
  fs.writeFileSync(other, 'secret');
  uploads.length = 0;
  showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [picked] });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('feedback screenshots', () => {
  it('previews only a file the user picked in the screenshot picker', async () => {
    const service = new FeedbackService();
    await service.pickScreenshots(0);

    expect(service.readImagePreview(picked)).toMatch(/^data:image\/png;base64,/);
    expect(service.readImagePreview(other)).toBeNull();
  });

  it('uploads only files the user picked', async () => {
    const service = new FeedbackService();
    await service.pickScreenshots(0);

    await service.submit({ type: 'bug', title: 't', description: 'd', screenshotPaths: [picked, other, '/etc/passwd'] });

    expect(uploads).toHaveLength(1);
  });
});
