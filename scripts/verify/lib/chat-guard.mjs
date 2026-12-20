// Chat scenarios must never start the owner's real Claude Code or Codex, or use their plan. A scenario
// wrapped in onProviderStandIns may launch a device only with the env of a ctx.providerStandIns call
// made in the same scenario, and the device must come up with the launcher's provider switch on.

import { CheckError } from './context.mjs';

const SWITCH = 'CV_PROVIDER_STAND_INS';

function switchIsOn(ctx, device, binDir) {
  return ctx.ui.mainEval(
    device,
    (_electron, expected) =>
      process.env.CV_PROVIDER_STAND_INS === expected &&
      ['spawn', 'spawnSync', 'execFile', 'execFileSync'].every((name) => process.getBuiltinModule('node:child_process')[name].name === 'redirectProvider') &&
      process.getBuiltinModule('node:module').createRequire(process.env.CV_MAIN_JS)('node-pty').spawn.name === 'redirectProvider',
    binDir,
    { label: 'check the provider switch' },
  );
}

function guarded(ctx) {
  const prepared = new Set();
  return {
    ...ctx,
    providerStandIns(recordings) {
      const standIns = ctx.providerStandIns(recordings);
      prepared.add(standIns.env[SWITCH]);
      return standIns;
    },
    async launchDevice(name, opts = {}) {
      const binDir = opts.env?.[SWITCH];
      if (!prepared.has(binDir)) {
        throw new CheckError(`Check failed: chat device ${name} must be launched with env from ctx.providerStandIns(...) so it runs the provider stand-ins, never a real Claude Code or Codex`);
      }
      const device = await ctx.launchDevice(name, opts);
      if ((await switchIsOn(ctx, device, binDir)) !== true) {
        throw new CheckError(`Check failed: chat device ${name} came up without the launcher's provider switch on`);
      }
      return device;
    },
  };
}

/** Wraps a chat scenario's run(ctx) so every device it launches runs the provider stand-ins. */
export function onProviderStandIns(run) {
  return (ctx) => run(guarded(ctx));
}
