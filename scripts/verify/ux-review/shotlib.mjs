import path from 'node:path';
import { captureWindow } from '../lib/window-capture.mjs';
import { sleep } from '../lib/ui.mjs';

/** Page screenshot (child windows laid over it) as <outDir>/<name>.png; the same name overwrites. */
export async function shot(h, name, { overlays } = {}) {
  const file = path.join(h.outDir, `${name}.png`);
  await sleep(450);
  await captureWindow(h.d, file, { method: 'page', ...(overlays ? { overlays } : {}) });
  console.log(`[ux] shot ${name}.png`);
  return file;
}

