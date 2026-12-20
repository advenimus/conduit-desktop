// @vitest-environment node
// macOS signs the agent helper as a program of its own: its own identifier, the hardened runtime and
// only the one entitlement Node needs, never the app's.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { helperSignOptions, HELPER_IDENTIFIER, HELPER_ENTITLEMENTS, isAgentHelper } = require('../mac-sign.cjs') as {
  helperSignOptions(base: Record<string, unknown>): Record<string, unknown>;
  HELPER_IDENTIFIER: string;
  HELPER_ENTITLEMENTS: string;
  isAgentHelper(appPath: string, file: string): boolean;
};

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.join(here, '..', '..');
const APP = '/b/release/mac-arm64/Conduit.app';

describe('signing the agent helper on macOS', () => {
  it("finds the helper in the app's resources and nothing else", () => {
    expect(isAgentHelper(APP, `${APP}/Contents/Resources/agent-helper/conduit-mcp`)).toBe(true);
    expect(isAgentHelper(APP, `${APP}/Contents/MacOS/Conduit`)).toBe(false);
    expect(isAgentHelper(APP, `${APP}/Contents/Resources/freerdp/conduit-freerdp`)).toBe(false);
    expect(isAgentHelper(APP, APP)).toBe(false);
  });

  it("gives it its own identifier, the hardened runtime and its own entitlements, keeping the app's other choices", () => {
    const base = { entitlements: '/b/build/entitlements.mac.inherit.plist', hardenedRuntime: true, timestamp: 'none', additionalArguments: ['--strict'] };
    expect(helperSignOptions(base)).toEqual({
      entitlements: HELPER_ENTITLEMENTS,
      hardenedRuntime: true,
      timestamp: 'none',
      additionalArguments: ['--strict', '--identifier', HELPER_IDENTIFIER],
    });
    expect(HELPER_IDENTIFIER).toBe('com.conduit.agent-helper');
  });

  it("asks for nothing beyond running JavaScript: no Keychain group, no foreign libraries, no debugger", () => {
    const plist = fs.readFileSync(HELPER_ENTITLEMENTS, 'utf8');
    expect(HELPER_ENTITLEMENTS).toBe(path.join(root, 'build', 'entitlements.agent-helper.plist'));
    expect([...plist.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1])).toEqual(['com.apple.security.cs.allow-jit']);
  });
});
