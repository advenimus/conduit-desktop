import type { Caller } from '../api/context.ts';

/** The Appwrite account fields the caller's identity rests on. */
export interface AccountUser {
  email?: string;
  emailVerification?: boolean;
}

/** auth.email(): an account's address counts only once its owner has confirmed it. */
export function verifiedEmail(user: AccountUser): string | null {
  return user.emailVerification === true && user.email ? user.email : null;
}

/** The function's own daily schedule has no caller. */
export function hasCaller(headers: Record<string, string>): boolean {
  return Boolean(headers['x-appwrite-user-id'] || headers['x-appwrite-client-ip']);
}

/** A signed-in caller whose email is looked up on first use. */
export function userCaller(uid: string, ip: string | null, loadUser: (uid: string) => Promise<AccountUser>): Caller {
  return { role: 'authenticated', uid, email: null, loadEmail: async () => verifiedEmail(await loadUser(uid)), ip };
}
