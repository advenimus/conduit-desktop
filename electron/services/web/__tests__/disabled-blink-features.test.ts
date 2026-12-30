// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { disableBlinkFeatures } from '../disabled-blink-features.js';

const ELECTRON_DIR = fileURLToPath(new URL('../../../', import.meta.url));
const OWNER = path.join('services', 'web', 'disabled-blink-features.ts');
const OTHER_LIST = /disable-blink-features|disableBlinkFeatures\s*:/;

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full);
    return /\.(ts|cts|mts)$/.test(entry.name) ? [full] : [];
  });
}

describe('browser features no page gets', () => {
  it('turns off XSLT and the exception that keeps it on for public alert documents', () => {
    const switches: [string, string | undefined][] = [];
    disableBlinkFeatures({ appendSwitch: (name, value) => switches.push([name, value]) });
    expect(switches).toEqual([['disable-blink-features', 'XSLT,EnableXSLTForCAPAlerts']]);
  });

  it('is set in main before any page can start', () => {
    const main = fs.readFileSync(path.join(ELECTRON_DIR, 'main.ts'), 'utf8');
    const call = main.indexOf('disableBlinkFeatures(app.commandLine)');
    expect(call).toBeGreaterThan(-1);
    expect(call).toBeLessThan(main.indexOf('app.whenReady().then('));
  });

  it('is the only list: Chromium keeps the last value, so a second one would drop this one', () => {
    const files = sourceFiles(ELECTRON_DIR);
    expect(files.length).toBeGreaterThan(100);
    const others = files.filter((f) => OTHER_LIST.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(ELECTRON_DIR, f));
    expect(others).toEqual([OWNER]);
  });
});
