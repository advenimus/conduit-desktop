// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

interface Run { shortId: string; tmpRoot: string; onCleanup(label: string, fn: () => unknown): void }

const { privateClipboardEnv, installPrivateClipboard } = (await import('../verify/lib/private-clipboard.mjs' as string)) as {
  privateClipboardEnv(run: Run, device: string, platform?: string): Record<string, string>;
  installPrivateClipboard(cp: { execSync: (command: string) => string }, env: Record<string, string>): void;
};

/** Prints which pasteboard a program gets when it asks for the general one. It reads and writes no clipboard. */
const PROBE = `#import <AppKit/AppKit.h>
int main(void) { @autoreleasepool {
  printf("%s\\n%s\\n", NSPasteboard.generalPasteboard.name.UTF8String, [NSPasteboard pasteboardWithName:NSPasteboardNameGeneral].name.UTF8String);
} return 0; }`;

describe.skipIf(process.platform !== 'darwin')('a test device\'s own clipboard', () => {
  let dir: string;
  let probe: string;
  const cleanups: Array<() => unknown> = [];
  const run = (): Run => ({ shortId: 'test01', tmpRoot: dir, onCleanup: (_label, fn) => { cleanups.push(fn); } });
  const general = (env: Record<string, string>) => execFileSync(probe, { env, encoding: 'utf8' }).trim().split('\n');

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-clipboard-'));
    probe = path.join(dir, 'probe');
    fs.writeFileSync(`${probe}.m`, PROBE);
    execFileSync('clang', ['-fobjc-arc', '-framework', 'AppKit', '-o', probe, `${probe}.m`]);
  }, 60_000);

  afterAll(async () => {
    for (const cleanup of cleanups) await cleanup();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('gives a program launched with its environment a pasteboard of the device, by either way of asking', () => {
    expect(general(privateClipboardEnv(run(), 'a1'))).toEqual(['cv-test01-a1', 'cv-test01-a1']);
    expect(general(privateClipboardEnv(run(), 'b2'))).toEqual(['cv-test01-b2', 'cv-test01-b2']);
    expect(general({})[0]).not.toContain('cv-');
  }, 60_000);

  it('releases each pasteboard once when the run ends, however often the device starts', () => {
    const before = cleanups.length;
    const one = run();
    privateClipboardEnv(one, 'c3');
    privateClipboardEnv(one, 'c3');
    expect(cleanups.length - before).toBe(1);
  }, 60_000);
});

describe('a test device\'s own clipboard, elsewhere', () => {
  it('asks for nothing off macOS', () => {
    const onCleanup = vi.fn();
    expect(privateClipboardEnv({ shortId: 'x', tmpRoot: '/nowhere', onCleanup }, 'a', 'linux')).toEqual({});
    expect(onCleanup).not.toHaveBeenCalled();
  });

  it('keeps the library out of what the app starts, and answers the app\'s own look at the real pasteboard with nothing', () => {
    const execSync = vi.fn((command: string) => `ran ${command}`);
    const cp = { execSync };
    const env = { CV_PASTEBOARD: 'cv-x-a', DYLD_INSERT_LIBRARIES: '/shim.dylib', PATH: '/bin' };
    installPrivateClipboard(cp, env);
    expect(env).toEqual({ CV_PASTEBOARD: 'cv-x-a', PATH: '/bin' });
    expect(cp.execSync("osascript -l AppleScript -e 'set pb to current application's NSPasteboard's generalPasteboard()'")).toBe('');
    expect(cp.execSync('uname')).toBe('ran uname');
    expect(execSync).toHaveBeenCalledTimes(1);
  });

  it('changes nothing for an app that was given no pasteboard', () => {
    const execSync = vi.fn(() => 'ran');
    const cp = { execSync };
    installPrivateClipboard(cp, {});
    expect(cp.execSync).toBe(execSync);
  });
});
