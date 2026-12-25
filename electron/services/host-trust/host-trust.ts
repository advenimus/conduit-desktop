// Decides whether a connection may go on to a server: a key or certificate trusted on this device connects;
// the user is asked about any other one. An agent's connection never trusts a server by itself: a new one
// is a question to the user, and a changed one is refused.

import type { CertificateFacts } from './certificate-facts.js';
import { hostPort, type KnownHost, type KnownHostsLookup, type ServerProtocol } from './known-hosts.js';
import type { TrustPromptInfo, TrustPromptOutcome } from './trust-prompts.js';

/** What the server showed during the handshake. */
export interface ServerIdentity {
  protocol: ServerProtocol;
  hop: 'gateway' | 'target';
  host: string;
  port: number;
  fingerprint: string;
  description: string;
  /** RDP only. */
  certificate?: CertificateFacts;
}

export type IdentityVerdict = { trusted: true } | { trusted: false; message: string };

/** `stopped` fires when the connection attempt ends, so an open question is taken down. */
export type IdentityCheck = (identity: ServerIdentity, stopped: AbortSignal) => Promise<IdentityVerdict>;

export type AgentTrustAnswer = { allowed: true } | { allowed: false; message: string };

/** Asks the user whether an agent's connection may trust a server this device has not trusted yet. */
export type AgentTrustQuestion = (identity: ServerIdentity, stopped: AbortSignal) => Promise<AgentTrustAnswer>;

export interface TrustPrompts {
  request(info: Omit<TrustPromptInfo, 'request_id'>, signal?: AbortSignal): Promise<TrustPromptOutcome>;
}

/** "host key", "certificate" or "gateway certificate". */
export function identityNoun(identity: Pick<ServerIdentity, 'protocol' | 'hop'>): string {
  if (identity.protocol === 'ssh') return 'host key';
  return identity.hop === 'gateway' ? 'gateway certificate' : 'certificate';
}

export function identityPlace(identity: Pick<ServerIdentity, 'host' | 'port'>): string {
  return hostPort(identity.host, identity.port);
}

function userRefusal(outcome: TrustPromptOutcome, identity: ServerIdentity): string {
  const what = `the ${identityNoun(identity)} of ${identityPlace(identity)}`;
  switch (outcome) {
    case 'aborted':
      return `The connection closed while the question about ${what} was open.`;
    case 'timeout':
      return `No one answered the question about ${what} within a minute, so Conduit did not connect. Connect again to see it.`;
    case 'no-window':
      return `Conduit could not show the question about ${what}, so it did not connect. Connect again from the app window.`;
    default:
      return `You did not trust ${what}, so Conduit did not connect.`;
  }
}

export function changedForAgentMessage(identity: ServerIdentity): string {
  const noun = identityNoun(identity);
  return (
    `The ${noun} of ${identityPlace(identity)} is not the one trusted on this device, so Conduit did not connect. ` +
    `A changed ${noun} can mean someone is intercepting the connection. Ask the user to open this connection in Conduit and check the new ${noun}.`
  );
}

export class HostTrust {
  constructor(
    private readonly store: KnownHostsLookup,
    private readonly prompts: TrustPrompts,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * For a connection the user opened: anything not trusted yet asks the user in the app. When another
   * connection changed what is trusted while the question was open, it asks again against that.
   */
  forUser(connectionName: string | null): IdentityCheck {
    return async (identity, stopped) => {
      for (;;) {
        const stored = this.trusted(identity);
        if (stored?.fingerprint === identity.fingerprint) return { trusted: true };
        const outcome = await this.prompts.request(
          {
            protocol: identity.protocol,
            kind: stored ? 'changed' : 'new',
            hop: identity.hop,
            host: identity.host,
            port: identity.port,
            connection_name: connectionName,
            fingerprint: identity.fingerprint,
            description: identity.description,
            certificate: identity.certificate ?? null,
            previous: stored ? { fingerprint: stored.fingerprint, description: stored.description, trusted_at: stored.trustedAt } : null,
          },
          stopped,
        );
        if (outcome !== 'once' && outcome !== 'always') return { trusted: false, message: userRefusal(outcome, identity) };
        if (this.trusted(identity)?.fingerprint !== stored?.fingerprint) continue;
        if (outcome === 'always') this.remember(identity);
        return { trusted: true };
      }
    };
  }

  /** For a connection an agent opened: a changed key is refused, a new one is a question to the user. */
  forAgent(ask: AgentTrustQuestion): IdentityCheck {
    return async (identity, stopped) => {
      const known = this.verdictFromStore(identity);
      if (known) return known;
      const answer = await ask(identity, stopped);
      if (!answer.allowed) return { trusted: false, message: answer.message };
      const knownNow = this.verdictFromStore(identity);
      if (knownNow) return knownNow;
      this.remember(identity);
      return { trusted: true };
    };
  }

  private trusted(identity: ServerIdentity): KnownHost | null {
    return this.store.get(identity.protocol, identity.host, identity.port);
  }

  /** What the trusted servers say about an agent's connection; null for a server not trusted yet. */
  private verdictFromStore(identity: ServerIdentity): IdentityVerdict | null {
    const stored = this.trusted(identity);
    if (!stored) return null;
    return stored.fingerprint === identity.fingerprint ? { trusted: true } : { trusted: false, message: changedForAgentMessage(identity) };
  }

  private remember(identity: ServerIdentity): void {
    try {
      this.store.remember(identity.protocol, identity.host, identity.port, {
        fingerprint: identity.fingerprint,
        description: identity.description,
        trustedAt: this.now().toISOString(),
      });
    } catch (e) {
      console.error('[host-trust] Could not save the trusted server; it is trusted for this connection only:', e);
    }
  }
}

/** Refuses every server; for a connection opened with no way to ask. */
export const refuseUnchecked: IdentityCheck = async (identity) => ({
  trusted: false,
  message: `Conduit could not check the ${identityNoun(identity)} of ${identityPlace(identity)}, so it did not connect.`,
});
