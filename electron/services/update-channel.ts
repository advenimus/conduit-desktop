/**
 * Beta update channel logic (docs/BETA_CHANNEL.md). Pure, so the renderer can share it.
 */

const PRERELEASE_VERSION = /^v?\d+\.\d+\.\d+-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*(\+[0-9A-Za-z.-]+)?$/;

export interface UpdateChannelTarget {
  allowPrerelease: boolean;
  allowDowngrade: boolean;
}

export function isPrereleaseVersion(version: string): boolean {
  return PRERELEASE_VERSION.test(version);
}

/** A saved choice wins; with none saved, a beta build gets beta updates. */
export function getEffectiveBetaUpdates(setting: boolean | undefined, version: string): boolean {
  return typeof setting === 'boolean' ? setting : isPrereleaseVersion(version);
}

/**
 * Sets both flags every time: electron-updater turns allowPrerelease on by itself for a beta build.
 * Never sets `channel`, which would also allow downgrades and look for files GitHub releases lack.
 */
export function applyUpdateChannel(updater: UpdateChannelTarget, enabled: boolean): void {
  updater.allowPrerelease = enabled;
  updater.allowDowngrade = false;
}

const VERSION_PARTS = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

function comparePrerelease(a: string | undefined, b: string | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  const as = a.split('.');
  const bs = b.split('.');
  for (let i = 0; i < Math.max(as.length, bs.length); i++) {
    const x = as[i];
    const y = bs[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xNum = /^\d+$/.test(x);
    const yNum = /^\d+$/.test(y);
    if (xNum && yNum && Number(x) !== Number(y)) return Number(x) < Number(y) ? -1 : 1;
    if (xNum !== yNum) return xNum ? -1 : 1;
    if (!xNum && x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** Semver precedence: negative when a comes before b; a prerelease comes before its release. Null when either is not a version. */
export function compareVersions(a: string, b: string): number | null {
  const x = VERSION_PARTS.exec(a);
  const y = VERSION_PARTS.exec(b);
  if (!x || !y) return null;
  for (let i = 1; i <= 3; i++) {
    const diff = Number(x[i]) - Number(y[i]);
    if (diff !== 0) return Math.sign(diff);
  }
  return comparePrerelease(x[4], y[4]);
}

/** The releases a build at `version` may show: none newer than itself, so notes merged ahead of a release stay hidden. */
export function releasesUpTo<T extends { version: string }>(version: string, releases: readonly T[]): T[] {
  return releases.filter((r) => {
    const order = compareVersions(r.version, version);
    return order !== null && order <= 0;
  });
}
