/**
 * A web entry's login address pattern: a regular expression the page address must match before its
 * login is filled on page load. Entries are shared, so a pattern is someone else's input: it is
 * checked when saved and again when read, and it only ever runs off the main process within a time
 * limit (login-pattern-match.ts). No imports, so the window checks a pattern with the same rule.
 */

export const LOGIN_PATTERN_MAX_LENGTH = 256;
/** A page address longer than this matches no pattern. */
export const LOGIN_PATTERN_MAX_PAGE_LENGTH = 2048;

export const LOGIN_PATTERN_TOO_LONG_MESSAGE = `The login URL pattern can be at most ${LOGIN_PATTERN_MAX_LENGTH} characters.`;
export const LOGIN_PATTERN_INVALID_MESSAGE = 'The login URL pattern is not a valid regular expression.';

/** Why the pattern cannot be saved; null when it is unset or usable. */
export function loginPatternProblem(pattern: unknown): string | null {
  if (pattern === undefined || pattern === null || pattern === '') return null;
  if (typeof pattern !== 'string') return LOGIN_PATTERN_INVALID_MESSAGE;
  if (pattern.length > LOGIN_PATTERN_MAX_LENGTH) return LOGIN_PATTERN_TOO_LONG_MESSAGE;
  try {
    new RegExp(pattern);
    return null;
  } catch {
    return LOGIN_PATTERN_INVALID_MESSAGE;
  }
}

/** The pattern as read from an entry, or null when it is unset or not usable. */
export function usableLoginPattern(pattern: unknown): string | null {
  return typeof pattern === 'string' && pattern !== '' && loginPatternProblem(pattern) === null ? pattern : null;
}

/** The login address pattern in an entry's config, read field by field. */
export function loginPatternInConfig(config: unknown): unknown {
  const autofill = typeof config === 'object' && config !== null ? (config as { autofill?: unknown }).autofill : undefined;
  return typeof autofill === 'object' && autofill !== null ? (autofill as { loginUrlPattern?: unknown }).loginUrlPattern : undefined;
}
