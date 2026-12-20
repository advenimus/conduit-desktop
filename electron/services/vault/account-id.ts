/** An account id is a backend id: letters, digits, dot, hyphen and underscore, no leading symbol, at most 36 characters. */

const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;

/** Returns the id unchanged, or throws before the caller builds a file name from it. */
export function requireAccountId(userId: unknown): string {
  if (typeof userId !== 'string' || !ACCOUNT_ID.test(userId)) throw new Error('Invalid account id');
  return userId;
}
