export const DEPS_STAMP_FILE = '.conduit-deps-version';

/**
 * Whether an existing helper (or deps install) matches the versions the build
 * scripts pin. Without an expected stamp there is nothing to compare, so the
 * caller's existence check stands.
 */
export function isHelperCurrent(bundleStamp: string | null, expected: string | null): boolean {
  if (expected === null) return true;
  return bundleStamp === expected;
}
