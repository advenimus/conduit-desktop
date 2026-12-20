import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app } from 'electron';
import { devServerUrl } from './env-config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** A page of the app itself: the dev server in development, the bundled pages when packaged. */
export function isAppUrl(url: string): boolean {
  try {
    if (!app.isPackaged) return new URL(url).origin === new URL(devServerUrl()).origin;
    return fileURLToPath(url).startsWith(path.join(__dirname, '../../dist'));
  } catch {
    return false;
  }
}
