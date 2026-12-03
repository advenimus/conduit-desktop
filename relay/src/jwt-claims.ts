export interface JwtClaims {
  userId: string;
  /** Expiry, in ms since the epoch. */
  expiresAt: number;
}

/**
 * The user and expiry an Appwrite JWT claims, read without checking the signature. Only Appwrite can
 * check a JWT; the relay uses these to refuse an expired one without asking, and to know when a
 * checked one runs out. Null when the token does not carry both.
 */
export function jwtClaims(jwt: string): JwtClaims | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const { userId, exp } = (parsed ?? {}) as { userId?: unknown; exp?: unknown };
  if (typeof userId !== 'string' || userId === '' || !Number.isFinite(exp)) return null;
  return { userId, expiresAt: (exp as number) * 1000 };
}
