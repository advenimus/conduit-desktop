/**
 * The question an agent's connection raises for a server this device has not trusted yet. It goes to the
 * user through the approval queue like any agent question (dialog, chat, tray, phone); Allow trusts the
 * key or certificate on this device and connects.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { Answer, QuestionInput, QuestionVault } from '../services/approval-queue.js';
import { NEW_SERVER } from '../services/chats/question-words.js';
import { certificateProblemText, issuerText } from '../services/host-trust/certificate-facts.js';
import { identityNoun, identityPlace, type AgentTrustQuestion, type HostTrust, type IdentityCheck, type ServerIdentity } from '../services/host-trust/host-trust.js';
import { SHORT_NAME_LENGTH } from '../services/host-trust/server-identity.js';
import { summaryCut } from './request-detail.js';
import type { GateConnection } from './external-agent-gate.js';

export interface AgentTrustDeps {
  readonly queue: { ask(input: QuestionInput, stopped?: AbortSignal): Promise<Answer> };
  /** The vault the request reached, as a question names it; null when none is open. */
  readonly questionVault: () => QuestionVault | null;
  readonly agentName: string;
  /** The tool that opens the connection. */
  readonly tool: string;
  /** The connection's name. */
  readonly target: string;
  readonly connection?: GateConnection;
}

/** A certificate's own words about names, on one line and cut short. The server writes them. */
function ownName(name: string): string {
  return name.length > SHORT_NAME_LENGTH ? `${name.slice(0, SHORT_NAME_LENGTH)}...` : name;
}

/** What Conduit found wrong comes first; what the certificate says about itself comes last. */
function certificateLines(identity: ServerIdentity): string[] {
  const facts = identity.certificate;
  return [
    ...(facts?.problems ?? []).map((problem) => `Warning: ${certificateProblemText(problem, identity.host)}`),
    ...(identity.description ? [`The server calls itself, unchecked: ${ownName(identity.description)}`] : []),
    ...(facts ? [`Issued by: ${ownName(issuerText(facts))}`, `Valid: ${facts.valid_from.slice(0, 10)} to ${facts.valid_to.slice(0, 10)}`] : []),
  ];
}

export function trustQuestionSummary(identity: ServerIdentity): string {
  const { protocol, fingerprint, description } = identity;
  const noun = identityNoun(identity);
  return [
    `Trust the ${noun} of ${identityPlace(identity)} on this device and connect? Conduit has no trusted ${noun} for this server on this device yet.`,
    protocol === 'ssh' ? `Fingerprint: ${fingerprint} (${description})` : `Fingerprint (SHA-256): ${fingerprint}`,
    `Say yes only if this fingerprint is the one the server's admin gives you.`,
    ...(protocol === 'rdp' ? certificateLines(identity) : []),
  ].join('\n');
}

/** Made while the agent's request is served, so the question names its chat and caller when the server answers later. */
export function askUserToTrust(deps: AgentTrustDeps): AgentTrustQuestion {
  const inRequest = AsyncLocalStorage.snapshot();
  return async (identity, stopped) => {
    const noun = identityNoun(identity);
    const place = identityPlace(identity);
    const vault = deps.questionVault();
    if (vault === null) {
      return { allowed: false, message: `No vault is open, so Conduit could not ask the user about the ${noun} of ${place}. It did not connect.` };
    }
    const summary = trustQuestionSummary(identity);
    deps.connection?.waiting?.();
    const signals = [stopped, deps.connection?.stopped].filter((s): s is AbortSignal => s !== undefined);
    const answer = await inRequest(() =>
      deps.queue.ask(
        {
          kind: 'always_ask',
          vault,
          agent_name: deps.agentName,
          detail: { type: 'tool_call', tool: deps.tool, tool_class: 'always-ask', target: deps.target, summary, summary_cut: summaryCut(summary), reason: NEW_SERVER },
          chat_scope: false,
        },
        AbortSignal.any(signals),
      ),
    );
    if (answer.choice !== 'deny') return { allowed: true };
    const said = answer.note ? ` Their note: ${answer.note}.` : '';
    return {
      allowed: false,
      message: `The user did not trust the ${noun} of ${place}, so Conduit did not connect.${said} Do not try to connect another way; ask the user what to do.`,
    };
  };
}

/** Who asks: the agent's name and the socket connection its request came in on. */
export interface TrustAsker {
  readonly agentName: string;
  readonly connection?: GateConnection;
}

/** The trust check for a connection an agent opens. */
export function agentIdentityCheck(
  state: { readonly hostTrust: HostTrust; readonly approvalQueue: AgentTrustDeps['queue'] },
  reached: { question(): QuestionVault | null },
  asker: TrustAsker,
  opening: { tool: string; target: string },
): IdentityCheck {
  const ask = askUserToTrust({ queue: state.approvalQueue, questionVault: () => reached.question(), agentName: asker.agentName, connection: asker.connection, ...opening });
  return (identity, stopped) => state.hostTrust.forAgent(ask)(identity, stopped);
}
