// @vitest-environment node
import { describe, it, expect } from 'vitest';

interface Device { name: string }
interface FakeCtx {
  providerStandIns(recordings: unknown): { env: Record<string, string> };
  launchDevice(name: string, opts?: { env?: Record<string, string> }): Promise<Device>;
  ui: { mainEval(device: Device, fn: unknown, arg: unknown, opts?: unknown): Promise<unknown> };
}

// The harness is plain .mjs without type declarations.
const { onProviderStandIns } = (await import('../verify/lib/chat-guard.mjs' as string)) as {
  onProviderStandIns(run: (ctx: FakeCtx) => Promise<void>): (ctx: FakeCtx) => Promise<void>;
};

function fakeCtx({ switchOn = true } = {}) {
  const launched: string[] = [];
  let made = 0;
  const ctx: FakeCtx = {
    providerStandIns: () => ({ env: { CV_PROVIDER_STAND_INS: `/run/provider-stand-ins-${++made}/bin`, CLAUDE_CONFIG_DIR: '/x' } }),
    launchDevice: async (name) => {
      launched.push(name);
      return { name };
    },
    ui: { mainEval: async () => switchOn },
  };
  return { ctx, launched };
}

describe('chat scenarios run only on the provider stand-ins', () => {
  it('refuses to launch a device that has no stand-ins env, before anything starts', async () => {
    const { ctx, launched } = fakeCtx();
    const scenario = onProviderStandIns(async (c) => {
      await c.launchDevice('ch1');
    });
    await expect(scenario(ctx)).rejects.toThrow(/ch1.*provider stand-ins/);
    expect(launched).toEqual([]);
  });

  it('refuses a hand-made env that did not come from providerStandIns in the same scenario', async () => {
    const { ctx, launched } = fakeCtx();
    const scenario = onProviderStandIns(async (c) => {
      await c.launchDevice('ch1', { env: { CV_PROVIDER_STAND_INS: '/somewhere/bin' } });
    });
    await expect(scenario(ctx)).rejects.toThrow(/provider stand-ins/);
    expect(launched).toEqual([]);
  });

  it('launches a device that carries the stand-ins env, again after a restart', async () => {
    const { ctx, launched } = fakeCtx();
    const scenario = onProviderStandIns(async (c) => {
      const standIns = c.providerStandIns({ claude: ['ask-allow-deny'] });
      await c.launchDevice('ch1', { env: standIns.env });
      await c.launchDevice('ch1', { env: { ...standIns.env, CV_CLOCK: '0' } });
    });
    await scenario(ctx);
    expect(launched).toEqual(['ch1', 'ch1']);
  });

  it('fails when the launched device did not turn the provider switch on', async () => {
    const { ctx, launched } = fakeCtx({ switchOn: false });
    const scenario = onProviderStandIns(async (c) => {
      await c.launchDevice('ch1', { env: c.providerStandIns({ codex: ['stream-reply'] }).env });
    });
    await expect(scenario(ctx)).rejects.toThrow(/ch1.*provider switch/);
    expect(launched).toEqual(['ch1']);
  });
});
