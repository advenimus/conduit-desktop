/**
 * Lets agents use secrets without seeing them (docs/KNOWLEDGE_BASE.md 2.2):
 * - before a typing request runs, refs in its text become real values, but only where the secret
 *   typing rule allows (secret-typing-rule.ts); anywhere else the user is asked first;
 * - before a reading request answers, vault secret values in its output become refs.
 * Requests that could hand a value back (page scripts) may not contain refs at all.
 */

import type { ApprovalQueue, QuestionVault, SecretInQuestion, SecretPart } from '../services/approval-queue.js';
import type { QuestionVaultSource } from '../services/question-vault.js';
import { hasRefs, parseRefs, type ParsedRef } from '../services/secrets/secret-refs.js';
import { SecretRefError, resolveRef, substituteRefs, type ResolverVault } from '../services/secrets/secret-resolver.js';
import { SecretScrubber, type ScrubVault } from '../services/secrets/secret-scrubber.js';
import { combinedVerdict, typingVerdict, type SecretOwnership } from '../services/secrets/secret-typing-rule.js';
import { agentDisplayName } from './agent-names.js';
import { errorResponse, type IpcResponse } from './ipc-response.js';
import {
  destinationOf,
  ownershipOf,
  type DestinationLabel,
  type DestinationState,
  type DestinationVault,
  type DestinationView,
} from './secret-destination.js';
import type { AgentIdentity } from './session-claims.js';
import { VAULT_LOCKED_CODE, vaultFailure } from './vault-guard.js';
import { VAULT_LOCKED_MESSAGE } from '../services/vault/vault-sync-bridge.js';
import { frontVault, type FrontVaultState, type RequestVault } from './request-vault.js';

type GuardVault = ResolverVault & ScrubVault & DestinationVault & { isUnlocked(): boolean };

export type GuardState = DestinationState & QuestionVaultSource & FrontVaultState & { readonly approvalQueue: ApprovalQueue };

type Reached = RequestVault<GuardVault>;

/** Who sent the request, and a signal that fires when its connection closes. */
export interface GuardCaller {
  readonly agent: AgentIdentity | null;
  readonly signal?: AbortSignal;
}

interface GuardRequest {
  type: string;
  payload?: Record<string, unknown>;
}

type Next = (request: GuardRequest) => Promise<IpcResponse>;

/** Text fields that are typed into a session or connection. */
const TYPED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  TerminalExecute: ['command'],
  RdpType: ['text'],
  VncType: ['text'],
  WebSessionType: ['text'],
  WebSessionFillInput: ['value'],
  ConnectionOpen: ['username', 'password'],
};

/** Byte-array fields (terminal keystrokes) that may hold refs. */
const TYPED_BYTES: Readonly<Record<string, string>> = {
  TerminalSendKeys: 'data',
};

/** Requests that sign in with a stored credential named by id. */
const CREDENTIAL_ID_FIELD: Readonly<Record<string, string>> = {
  ConnectionOpen: 'credential_id',
};

const NO_REFS: Readonly<Record<string, string>> = {
  WebSessionExecuteJs: 'code',
};

const SCRUBBED = new Set([
  'TerminalExecute',
  'TerminalSendKeys',
  'TerminalReadScreen',
  'TerminalReadBuffer',
  'CommandExecute',
  'WebSessionReadContent',
  'WebSessionGetElements',
  'WebSessionExecuteJs',
  'WebSessionGetTitle',
  'WebSessionGetUrl',
]);

const scrubber = new SecretScrubber();

export function clearSecretScrubber(): void {
  scrubber.clear();
}

/** Scrubs text with the open vault's secret values; null when no vault is open to scrub with. */
export function vaultScrubber(state: Pick<GuardState, 'getActiveVault'>): ((text: string) => string) | null {
  const vault = state.getActiveVault() as GuardVault | undefined;
  return scrubberFor(vault && vault.isUnlocked() ? [vault] : []);
}

/** Scrubs text with the secret values of every vault given; null when there is none to scrub with. */
export function scrubberFor(vaults: readonly unknown[]): ((text: string) => string) | null {
  if (vaults.length === 0) return null;
  return (text) => vaults.reduce<string>((out, vault) => scrubber.scrub(vault as GuardVault, out), text);
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
const encoder = new TextEncoder();

/** What in a request would put a stored secret somewhere. */
interface SecretUse {
  readonly textFields: readonly string[];
  /** Keystroke bytes decoded to text, when they hold refs. */
  readonly decoded: string | null;
  readonly refs: readonly ParsedRef[];
  readonly credentialId: string | null;
}

function secretUseOf(request: GuardRequest): SecretUse | null {
  const payload = request.payload ?? {};
  const textFields = (TYPED_FIELDS[request.type] ?? []).filter((f) => typeof payload[f] === 'string' && hasRefs(payload[f] as string));
  const bytesField = TYPED_BYTES[request.type];
  let decoded: string | null = null;
  if (bytesField && Array.isArray(payload[bytesField])) {
    try {
      const text = utf8.decode(Uint8Array.from(payload[bytesField] as number[]));
      if (hasRefs(text)) decoded = text;
    } catch {
      // Not valid UTF-8 (raw control bytes): refs can't be in it.
    }
  }
  const credField = CREDENTIAL_ID_FIELD[request.type];
  const credentialId = credField && typeof payload[credField] === 'string' && payload[credField] ? (payload[credField] as string) : null;
  const texts = [...textFields.map((f) => payload[f] as string), ...(decoded !== null ? [decoded] : [])];
  const refs = texts.flatMap((t) => parseRefs(t));
  if (refs.length === 0 && credentialId === null) return null;
  return { textFields, decoded, refs, credentialId };
}

function partOf(ref: ParsedRef): SecretPart {
  return ref.kind === 'secret' ? 'value' : (ref.field ?? 'password');
}

interface Use {
  readonly ownership: SecretOwnership;
  readonly part: SecretPart;
}

/** Every stored secret the request would use. Throws SecretRefError for a ref that can't be typed. */
function usesOf(vault: GuardVault, use: SecretUse): Use[] {
  const out: Use[] = [];
  for (const ref of use.refs) {
    resolveRef(vault, ref);
    const ownership = ownershipOf(vault, ref.id);
    if (!ownership) throw new SecretRefError(`No secret or credential with id ${ref.id} in this vault. Read the entry again for current refs.`);
    out.push({ ownership, part: partOf(ref) });
  }
  if (use.credentialId !== null) {
    // A credential id the vault doesn't have signs in with nothing; the request reports it as not found.
    const ownership = ownershipOf(vault, use.credentialId);
    if (ownership) out.push({ ownership, part: 'login' });
  }
  return out;
}

function nameOf(vault: GuardVault, id: string | null): string | null {
  if (!id) return null;
  try {
    return vault.getEntryMeta(id).name;
  } catch {
    return null;
  }
}

function inQuestion(vault: GuardVault, use: Use): SecretInQuestion {
  return {
    secret_kind: use.ownership.ownerId ? 'secret' : 'credential',
    target_id: use.ownership.id,
    target_name: nameOf(vault, use.ownership.id) ?? use.ownership.id,
    owner_name: nameOf(vault, use.ownership.ownerId),
    part: use.part,
  };
}

function substitute(request: GuardRequest, vault: GuardVault, use: SecretUse): GuardRequest {
  const payload = request.payload ?? {};
  const next: Record<string, unknown> = { ...payload };
  for (const f of use.textFields) next[f] = substituteRefs(vault, payload[f] as string).text;
  if (use.decoded !== null) next[TYPED_BYTES[request.type]] = Array.from(encoder.encode(substituteRefs(vault, use.decoded).text));
  return { ...request, payload: next };
}

const NOT_TYPED = 'Nothing was typed.';

/**
 * Asks the user before secrets are typed off their asset. After Once the destination is read again,
 * and the request runs only if the caller is still connected and nothing the question showed has
 * changed. The checks, the substitution and the hand-off to `next` run in one synchronous turn, so
 * no other request can move the destination in between.
 */
async function askThenRun(
  request: GuardRequest,
  state: GuardState,
  reached: Reached,
  caller: GuardCaller,
  next: Next,
  vault: GuardVault,
  use: SecretUse,
  asked: Use[],
  questionVault: QuestionVault,
  before: DestinationView & { label: DestinationLabel },
): Promise<IpcResponse> {
  const answer = await state.approvalQueue.ask({
    kind: 'always_ask',
    vault: questionVault,
    agent_name: agentDisplayName(caller.agent),
    detail: { type: 'type_secret', secrets: asked.map((u) => inQuestion(vault, u)), destination: before.label },
  });
  if (answer.choice === 'deny') {
    const note = answer.note ? ` Their note: ${answer.note}` : '';
    return errorResponse('APPROVAL_DENIED', `The user did not allow typing this secret here.${note} ${NOT_TYPED}`);
  }
  if (caller.signal?.aborted) {
    return errorResponse('CALLER_GONE', `The request's connection closed before the user answered. ${NOT_TYPED}`);
  }
  if (reached.unlocked() !== vault || reached.question()?.id !== questionVault.id) {
    return errorResponse('VAULT_LOCKED', `The vault locked or changed while waiting for the user. ${NOT_TYPED}`);
  }
  if (destinationOf(state, request, reached).key !== before.key) {
    return errorResponse('DESTINATION_CHANGED', `Where this would be typed changed while waiting for the user. ${NOT_TYPED}`);
  }
  return runSubstituted(request, vault, use, next);
}

function runSubstituted(request: GuardRequest, vault: GuardVault, use: SecretUse, next: Next): Promise<IpcResponse> {
  let substituted: GuardRequest;
  try {
    substituted = substitute(request, vault, use);
  } catch (e) {
    if (e instanceof SecretRefError) return Promise.resolve(errorResponse(e.code, e.message));
    throw e;
  }
  return next(substituted);
}

/** Runs the request with its refs typed only where the rule allows, asking the user where it doesn't. */
function typeWhereAllowed(request: GuardRequest, state: GuardState, caller: GuardCaller, next: Next, reached: Reached): Promise<IpcResponse> {
  const use = secretUseOf(request);
  if (!use) return next(request);

  const vault = reached.unlocked();
  if (!vault) {
    return Promise.resolve(errorResponse('VAULT_LOCKED', 'The vault is locked, so secret refs cannot be used. Ask the user to unlock Conduit.'));
  }

  let uses: Use[];
  try {
    uses = usesOf(vault, use);
  } catch (e) {
    if (e instanceof SecretRefError) return Promise.resolve(errorResponse(e.code, e.message));
    throw e;
  }
  if (uses.length === 0) return next(request);
  const before = destinationOf(state, request, reached);
  const verdicts = uses.map((u) => typingVerdict(u.ownership, before.destination));
  const verdict = combinedVerdict(verdicts);
  if (verdict === 'refuse' || before.label === null) {
    return Promise.resolve(errorResponse('SECRET_REF_ERROR', `Secret refs can only be typed into an open session. ${NOT_TYPED}`));
  }
  if (verdict === 'type') return runSubstituted(request, vault, use, next);
  const questionVault = reached.question();
  if (!questionVault) return Promise.resolve(errorResponse('VAULT_LOCKED', 'The vault is locked. Ask the user to unlock Conduit.'));
  const asked = uses.filter((_, i) => verdicts[i] === 'ask');
  return askThenRun(request, state, reached, caller, next, vault, use, asked, questionVault, { ...before, label: before.label });
}

export async function guardSecrets(
  request: GuardRequest,
  state: GuardState,
  next: Next,
  caller: GuardCaller = { agent: null },
  reached: Reached = frontVault(state),
): Promise<IpcResponse> {
  const noRefField = NO_REFS[request.type];
  const noRefValue = noRefField ? request.payload?.[noRefField] : undefined;
  if (typeof noRefValue === 'string' && hasRefs(noRefValue)) {
    return errorResponse('SECRET_REF_ERROR', 'Secret refs cannot be used in page scripts. Use website_fill_input or website_type instead.');
  }

  const response = await typeWhereAllowed(request, state, caller, next, reached);
  // Errors are scrubbed too: some quote the substituted input (a busy terminal names its running command).
  if (response.type === 'Success' && !SCRUBBED.has(request.type)) return response;
  return reached.reached().reduce((out, { vault }) => scrubbed(vault, out), response);
}

/**
 * A vault that blocks reads (another device took it over) can't list the values to scrub, so the
 * reply is withheld: the agent gets the locked error, which carries nothing from the request.
 */
function scrubbed(vault: GuardVault, response: IpcResponse): IpcResponse {
  try {
    return { ...response, payload: scrubber.scrubDeep(vault, response.payload) };
  } catch (e) {
    if ((e as Error | null)?.name !== 'VaultLockedError') throw e;
    return (e as { reason?: unknown }).reason ? vaultFailure(VAULT_LOCKED_CODE, e) : errorResponse(VAULT_LOCKED_CODE, VAULT_LOCKED_MESSAGE);
  }
}
