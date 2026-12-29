/**
 * The app's font for the popup menu window. That page is a string with no address of its own, so it cannot load
 * a file: the bytes are read once per app start and handed to each menu by script, which its content rules
 * leave alone.
 */

import { app } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { devServerUrl } from '../services/env-config.js';

const ASSETS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../dist/assets');
const DEV_FONT = 'design-system/fonts/InterVariable.woff2';
/** The upright file as the build names it: an eight-character hash and nothing else, so never the italic one. */
const BUILT_FONT = /^InterVariable-[\w-]{8}\.woff2$/;
const WOFF2_SIGNATURE = 'wOF2';

let script: string | null = null;
let loading: Promise<void> | null = null;

export function builtFontName(files: readonly string[]): string | null {
  return files.find((file) => BUILT_FONT.test(file)) ?? null;
}

/** The page adds the font under the same rules as design-system/fonts/fonts.css and answers when text can use it. */
export function fontScript(font: Buffer): string {
  return `(function () {
  var face = new FontFace('Inter', Uint8Array.fromBase64('${font.toString('base64')}'), { weight: '100 900', featureSettings: '"calt" 0' });
  return face.load().then(function () { document.fonts.add(face); return true; });
})()`;
}

async function readFont(): Promise<Buffer> {
  if (!app.isPackaged) {
    const response = await fetch(devServerUrl(DEV_FONT));
    if (!response.ok) throw new Error(`the dev server answered ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }
  const name = builtFontName(await fs.readdir(ASSETS_DIR));
  if (!name) throw new Error(`no InterVariable font in ${ASSETS_DIR}`);
  return fs.readFile(path.join(ASSETS_DIR, name));
}

/** Reads the font. A failed read is tried again with the next call; menus use the system font until then. */
export function loadMenuFont(): Promise<void> {
  loading ??= readFont()
    .then((font) => {
      if (font.toString('latin1', 0, WOFF2_SIGNATURE.length) !== WOFF2_SIGNATURE) throw new Error('it is not a woff2 file');
      script = fontScript(font);
    })
    .catch((err: unknown) => {
      loading = null;
      console.warn('[menu] Could not read the font for popup menus; they use the system font:', err);
    });
  return loading;
}

/** What a menu page runs to get the font, or null while it is not here yet. */
export function menuFontScript(): string | null {
  return script;
}
