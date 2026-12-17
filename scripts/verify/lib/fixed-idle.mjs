// The launcher's system idle time: a device never reads how long the real Mac has been left alone.
// powerMonitor.getSystemIdleTime answers the probe's `seconds` (0, a user at the machine, from launch
// on), which the harness changes with stubSystemIdle (lib/lifecycle-flows.mjs). The idle auto-lock
// (ipc/vault-idle.js) and the session host's activity flag both read it; each read is counted per
// caller from the stack. Only the launcher, which the harness writes per device, loads this file.

const IDLE_LOCK_CALLER = /[\\/]vault-idle\.js:/;

/** Replaces `powerMonitor.getSystemIdleTime`; returns the probe { seconds, idleLock, other }. */
export function installFixedIdle(powerMonitor) {
  const probe = { seconds: 0, idleLock: 0, other: 0 };
  powerMonitor.getSystemIdleTime = () => {
    if (IDLE_LOCK_CALLER.test(new Error().stack ?? '')) probe.idleLock += 1;
    else probe.other += 1;
    return probe.seconds;
  };
  return probe;
}
