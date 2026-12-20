import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto';

export interface Link {
  id: string;
  host_id: string;
}

/** Signs `claims` for `purpose` as the server's relay_token and pairing_push_register do. */
export function signClaims(claims: unknown, key: KeyObject, purpose = 'conduit-relay-v1.'): string {
  const payload = Buffer.from(typeof claims === 'string' ? claims : JSON.stringify(claims)).toString('base64url');
  return `${payload}.${sign(null, Buffer.from(purpose + payload), key).toString('base64url')}`;
}

/** A throwaway Ed25519 pair, its public half as the relay's setting reads it. */
export function throwawayKey(): { privateKey: KeyObject; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privateKey, publicKey: publicKey.export({ format: 'jwk' }).x as string };
}

export const RELAY_TOKEN_SECONDS = 300;

/**
 * Stands in for the server's `relay_token`: it knows each user's plan and links, and signs a token
 * for one link of a user from what it knows when asked, with a throwaway key.
 */
export class Issuer {
  readonly key = throwawayKey();
  readonly plans = new Map<string, boolean>();
  readonly links = new Map<string, Link[]>();
  /** Ms since the epoch the next tokens say they were issued at; the real clock when unset. */
  clock: number | null = null;

  get publicKey(): string {
    return this.key.publicKey;
  }

  /** A user on a plan with pairing (or not), with links. */
  user(userId: string, { pairing = true, links = [] as Link[] } = {}): this {
    this.plans.set(userId, pairing);
    this.links.set(userId, links);
    return this;
  }

  /** A token for `linkId` of `userId` as the server would sign it now. */
  token(userId: string, linkId: string, { lifetimeSeconds = RELAY_TOKEN_SECONDS } = {}): string {
    const iat = Math.floor((this.clock ?? Date.now()) / 1000);
    const live = (this.links.get(userId) ?? []).filter((l) => l.id === linkId);
    return signClaims(
      { u: userId, l: linkId, scope: 'relay', iat, exp: iat + lifetimeSeconds, pairing_allowed: this.plans.get(userId) ?? false, links: live },
      this.key.privateKey,
    );
  }

  /** Takes a link out of a user's live links, as removing the pairing does. */
  remove(userId: string, linkId: string): void {
    this.links.set(userId, (this.links.get(userId) ?? []).filter((l) => l.id !== linkId));
  }
}
