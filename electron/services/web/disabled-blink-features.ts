/**
 * Browser features turned off for every page. Set once for the whole app: a view without its own
 * setting can share a process with one that has it, and per-view settings cost Electron its spare
 * page process.
 *
 * XSLT: libxslt has a memory-safety flaw this Chromium has no fix for, and any site could reach it.
 * EnableXSLTForCAPAlerts would keep it on for any document that calls itself a public alert.
 */
const DISABLED_BLINK_FEATURES = ['XSLT', 'EnableXSLTForCAPAlerts'];

export function disableBlinkFeatures(commandLine: { appendSwitch(name: string, value?: string): void }): void {
  commandLine.appendSwitch('disable-blink-features', DISABLED_BLINK_FEATURES.join(','));
}
