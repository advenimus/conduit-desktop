/**
 * Lets agents use secrets without seeing them (docs/KNOWLEDGE_BASE.md 2.2):
 * - before a typing request runs, refs in its text become real values, but only where the secret
 *   typing rule allows (secret-typing-rule.ts); anywhere else the user is asked first;
 * - a page a secret was typed into is read (screenshot, page text, page script), or given input that
 *   could copy its text out (page-input.ts), only after the user allows it, while the value is still
 *   there to read (page-secret.ts); while any web page holds one, input that could paste the clipboard
 *   asks too;
 * - before a reading request answers, vault secret values in its output become refs.
 * Requests that could hand a value back (page scripts) may not contain refs at all.
 */

import type { ApprovalQueue, QuestionVault, SecretInQuestion, SecretPart } from '../services/approval-queue.js';
import { hasRefs, type ParsedRef } from '../services/secrets/secret-refs.js';
import type { HideSecrets } from '../services/secrets/hide-secrets.js';
import { SecretRefError, resolveRef, substituteRefs, type ResolverVault } from '../services/secrets/secret-resolver.js';
import { SecretScrubber, type ScrubVault } from '../services/secrets/secret-scrubber.js';
import {
  combinedVerdict,
  reachesItsAsset,
  typingVerdict,
  type Destination,
  type SecretOwnership,
  type ShownReason,
} from '../services/secrets/secret-typing-rule.js';
import type { AgentPage } from '../services/web/manager.js';
import type { PageReason } from '../services/approval-queue.js';
import { describeRequest, textAroundSecret } from './request-detail.js';
import { EMPTY_LINE, type TypedLine } from './typed-lines.js';
import { inputMayCarryOut, inputMayEditText, inputMayPaste } from './page-input.js';
import type { DestinationPins } from '../services/secrets/destination-pin.js';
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
import type { RequestVault } from './request-vault.js';
import { secretUseOf, TYPED_BYTES, type SecretUse } from './typed-secrets.js';
import { SHOWN_COMMAND } from './terminal-requests.js';
import { isUsable } from '../services/open-vaults.js';
import type { SessionVault } from '../services/session-record.js';

type GuardVault = ResolverVault & ScrubVault & DestinationVault & { isUnlocked(): boolean };

export type GuardState = Omit<DestinationState, 'destinationPins' | 'webManager'> & {
  readonly webManager: DestinationState['webManager'] & {
    markAgentPage(sessionId: string, mark: 'scripted' | 'secret', values?: readonly string[], how?: 'fill' | 'keys'): void;
    beforeAgentRequest(sessionId: string | null): Promise<void>;
    agentEditsText(sessionId: string, underWay: boolean): () => void;
  };
  readonly destinationPins: Pick<DestinationPins, 'matches' | 'pin'>;
  readonly approvalQueue: ApprovalQueue;
  readonly openVaults: { list(): readonly { readonly vault: unknown; readonly lockReason?: unknown }[] };
};

type Reached = RequestVault<GuardVault>;

/** Who sent the request, a signal that fires when its connection closes, and how to tell it the user is being asked. */
export interface GuardCaller {
  readonly agent: AgentIdentity | null;
  readonly signal?: AbortSignal;
  /** Tells the caller the request waits for the user, so it stops timing the call (server.ts WAITING_LINE). */
  readonly waiting?: () => void;
  /** What was typed into the request's session and not sent yet (typed-lines.ts). Absent: nothing. */
  readonly typedBefore?: TypedLine;
}

interface GuardRequest {
  type: string;
  payload?: Record<string, unknown>;
  /** The values put in place of the refs in its text, in their order. */
  filledIn?: readonly string[];
}

type Next = (request: GuardRequest) => Promise<IpcResponse>;

const encoder = new TextEncoder();

const NO_REFS: Readonly<Record<string, string>> = {
  WebSessionExecuteJs: 'code',
};

/** Requests that read what a page holds: its pixels, its text, or whatever a script returns. */
const PAGE_READS = new Set(['WebSessionScreenshot', 'WebSessionReadContent']);

/** Requests that run the agent's own code in the page. */
const PAGE_SCRIPTS = new Set(['WebSessionExecuteJs']);

/**
 * Requests that read a page's address, title or elements: they show no field values, so they ask only
 * when the address or title holds a value typed into the page before it (a form sent with GET).
 */
const ADDRESS_READS = new Set(['WebSessionGetUrl', 'WebSessionGetTitle', 'WebSessionGetTabs', 'WebSessionGetElements']);

/** Typing requests whose text goes into a web page. */
const PAGE_TYPING = new Set(['WebSessionType', 'WebSessionFillInput']);

/** Tells a field fill to fill only a password field. Set here only, never taken from the caller. */
export const PASSWORD_FIELD_ONLY = 'password_field_only';
export const NOT_PASSWORD_FIELD = 'NOT_PASSWORD_FIELD';

/** The caller's request without the fields only the guard sets. */
function withoutGuardFields(request: GuardRequest): GuardRequest {
  if (request.payload === undefined || !(PASSWORD_FIELD_ONLY in request.payload || SHOWN_COMMAND in request.payload)) return request;
  const { [PASSWORD_FIELD_ONLY]: _only, [SHOWN_COMMAND]: _shown, ...payload } = request.payload;
  return { ...request, payload };
}

/** A username is not secret: agents read it with the credential. */
const isSecretPart = (part: SecretPart): boolean => part !== 'username';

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
  'WebSessionGetTabs',
  'ConnectionList',
  'ScheduledChatList',
  'ScheduledChatCreate',
  'ScheduledChatUpdate',
]);

const scrubber = new SecretScrubber();

export function clearSecretScrubber(): void {
  scrubber.clear();
}

/** Scrubs text with the secret values of every vault given; null when there is none to scrub with. */
export function scrubberFor(vaults: readonly unknown[]): ((text: string) => string) | null {
  if (vaults.length === 0) return null;
  return (text) => vaults.reduce<string>((out, vault) => scrubber.scrub(vault as GuardVault, out), text);
}

function partOf(ref: ParsedRef): SecretPart {
  return ref.kind === 'secret' ? 'value' : (ref.field ?? 'password');
}

interface Use {
  readonly ownership: SecretOwnership;
  readonly part: SecretPart;
}

/** Every stored secret the request would use. Throws SecretRefError for a ref that can't be typed. */
function usesOf(vault: GuardVault, use: SecretUse, from: SessionVault | null, pins: GuardState['destinationPins']): Use[] {
  const out: Use[] = [];
  for (const ref of use.refs) {
    resolveRef(vault, ref);
    const ownership = ownershipOf(vault, ref.id, from, pins);
    if (!ownership) throw new SecretRefError(`No secret or credential with id ${ref.id} in this vault. Read the entry again for current refs.`);
    out.push({ ownership, part: partOf(ref) });
  }
  if (use.credentialId !== null) {
    // A credential id the vault doesn't have signs in with nothing; the request reports it as not found.
    const ownership = ownershipOf(vault, use.credentialId, from, pins);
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
  const filledIn: string[] = [];
  const filled = (text: string): string => {
    const { text: out, used } = substituteRefs(vault, text);
    filledIn.push(...used.map(({ value }) => value));
    return out;
  };
  for (const f of use.textFields) next[f] = filled(payload[f] as string);
  if (request.type === 'TerminalExecute') next[SHOWN_COMMAND] = payload.command;
  if (use.decoded !== null) next[TYPED_BYTES[request.type]] = Array.from(encoder.encode(filled(use.decoded)));
  return { ...request, payload: next, filledIn };
}

const NOT_TYPED = 'Nothing was typed.';
const NOT_READ = 'Nothing was read.';

/**
 * Asks the user before secrets are typed where the rule does not allow. After Once the destination is read again,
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
  reason: ShownReason | undefined,
): Promise<IpcResponse> {
  caller.waiting?.();
  const answer = await state.approvalQueue.ask({
    kind: 'always_ask',
    vault: questionVault,
    agent_name: agentDisplayName(caller.agent),
    detail: {
      type: 'type_secret',
      ...(reason ? { reason } : {}),
      secrets: asked.map((u) => inQuestion(vault, u)),
      destination: before.label,
      // A new connection has no text around the secret: its address is the destination.
      ...(before.label.kind === 'session' && textAroundSecret(request, caller.typedBefore ?? EMPTY_LINE)),
    },
  }, caller.signal);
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
  pinAllowed(state, vault, before.destination, asked);
  return runSubstituted(request, state, vault, use, next);
}

/**
 * The user saw the destination and allowed it: its asset, and each embedded secret of that asset the
 * question named, are pinned on this device as they are now.
 */
function pinAllowed(state: GuardState, vault: GuardVault, destination: Destination, asked: readonly Use[]): void {
  if (destination.kind !== 'session' || destination.asset === null) return;
  const { asset } = destination;
  const secrets = asked.filter((u) => u.ownership.ownerId === asset.id).map((u) => u.ownership.id);
  state.destinationPins.pin(asset.vault, vault, [asset.id, ...secrets]);
}

/** The session a request acts in, by its id. */
function sessionOf(request: GuardRequest): string | null {
  const id = request.payload?.session_id;
  return typeof id === 'string' && id ? id : null;
}

/** Marks the page in front of a web session; false when the session is gone. */
function markPage(state: GuardState, sessionId: string, mark: 'scripted' | 'secret', values: readonly string[] = [], how: 'fill' | 'keys' = 'keys'): boolean {
  try {
    state.webManager.markAgentPage(sessionId, mark, values, how);
    return true;
  } catch (err) {
    console.warn('[secret-guard] could not mark the page in front of a web session', { name: err instanceof Error ? err.name : 'Error' });
    return false;
  }
}

/**
 * A secret typed into a page marks it before the text is sent, in the same turn, so no read of the
 * page can slip in between unasked.
 */
function runSubstituted(request: GuardRequest, state: GuardState, vault: GuardVault, use: SecretUse, next: Next): Promise<IpcResponse> {
  let substituted: GuardRequest;
  try {
    substituted = substitute(request, vault, use);
  } catch (e) {
    if (e instanceof SecretRefError) return Promise.resolve(errorResponse(e.code, e.message));
    throw e;
  }
  const secretRefs = use.refs.filter((ref) => isSecretPart(partOf(ref)));
  if (!PAGE_TYPING.has(request.type) || secretRefs.length === 0) return handOn(state, next)(substituted);
  const sessionId = sessionOf(request);
  const values = secretRefs.map((ref) => resolveRef(vault, ref).value);
  const how = request.type === 'WebSessionFillInput' ? 'fill' : 'keys';
  // Marks already on the session's pages first: this request's own mark is made after.
  const sent = editsSent(state, request);
  if (sessionId === null || !markPage(state, sessionId, 'secret', values, how)) {
    sent();
    return Promise.resolve(errorResponse('WEB_ERROR', `The page is gone. ${NOT_TYPED}`));
  }
  return next(substituted).finally(sent);
}

/**
 * Agent input that could change the text of a page of its web session (page-input.ts) ends any early
 * end of the marks on the session's pages, in the turn it is handed on (page-secret.ts). Input that
 * lands over time does the same to marks made until it is done; a fill writes once, in the script that
 * sends it. Returns the call that says it is done.
 */
function editsSent(state: GuardState, request: GuardRequest): () => void {
  const sessionId = sessionOf(request);
  if (sessionId === null || !inputMayEditText(request.type, request.payload ?? {})) return () => undefined;
  return state.webManager.agentEditsText(sessionId, request.type !== 'WebSessionFillInput');
}

/** Hands a request on, after `editsSent`. */
function handOn(state: GuardState, next: Next): Next {
  return (request) => {
    const sent = editsSent(state, request);
    return next(request).finally(sent);
  };
}

/** How the agent could read the asked secrets back at their own asset; undefined when any goes off its asset. */
function reasonOf(asked: readonly Use[], destination: Destination): ShownReason | undefined {
  if (destination.kind !== 'session' || destination.shows === null) return undefined;
  return asked.every((u) => reachesItsAsset(u.ownership, destination)) ? destination.shows : undefined;
}

/**
 * Types where the rule allows with no question. A secret filled into a page field goes only into a
 * password field, which the fill checks in the same script that fills it; any other field asks.
 */
async function typeUnasked(
  request: GuardRequest,
  state: GuardState,
  reached: Reached,
  caller: GuardCaller,
  next: Next,
  vault: GuardVault,
  use: SecretUse,
  uses: Use[],
  before: DestinationView,
): Promise<IpcResponse> {
  const secrets = uses.filter((u) => isSecretPart(u.part));
  if (request.type !== 'WebSessionFillInput' || secrets.length === 0) return runSubstituted(request, state, vault, use, next);
  const passwordOnly = { ...request, payload: { ...request.payload, [PASSWORD_FIELD_ONLY]: true } };
  const response = await runSubstituted(passwordOnly, state, vault, use, next);
  if (response.type !== 'Error' || (response.payload as { code?: unknown }).code !== NOT_PASSWORD_FIELD) return response;
  const questionVault = reached.question();
  if (!questionVault) return errorResponse('VAULT_LOCKED', 'The vault is locked. Ask the user to unlock Conduit.');
  const now = destinationOf(state, request, reached);
  if (now.key !== before.key || now.label === null) {
    return errorResponse('DESTINATION_CHANGED', `Where this would be typed changed while it was being typed. ${NOT_TYPED}`);
  }
  return askThenRun(request, state, reached, caller, next, vault, use, secrets, questionVault, { ...now, label: now.label }, 'field');
}

/** Runs the request with its refs typed only where the rule allows, asking the user where it doesn't. */
function typeWhereAllowed(request: GuardRequest, state: GuardState, caller: GuardCaller, next: Next, reached: Reached): Promise<IpcResponse> {
  const use = secretUseOf(request);
  if (!use) return handOn(state, next)(request);

  const vault = reached.unlocked();
  if (!vault) {
    return Promise.resolve(errorResponse('VAULT_LOCKED', 'The vault is locked, so secret refs cannot be used. Ask the user to unlock Conduit.'));
  }

  let uses: Use[];
  try {
    uses = usesOf(vault, use, reached.ref(), state.destinationPins);
  } catch (e) {
    if (e instanceof SecretRefError) return Promise.resolve(errorResponse(e.code, e.message));
    throw e;
  }
  if (uses.length === 0) return handOn(state, next)(request);
  const before = destinationOf(state, request, reached);
  const verdicts = uses.map((u) => typingVerdict(u.ownership, before.destination, u.part));
  const verdict = combinedVerdict(verdicts);
  if (verdict === 'refuse' || before.label === null) {
    return Promise.resolve(errorResponse('SECRET_REF_ERROR', `Secret refs can only be typed into an open session. ${NOT_TYPED}`));
  }
  if (verdict === 'type') return typeUnasked(request, state, reached, caller, next, vault, use, uses, before);
  const questionVault = reached.question();
  if (!questionVault) return Promise.resolve(errorResponse('VAULT_LOCKED', 'The vault is locked. Ask the user to unlock Conduit.'));
  const asked = uses.filter((_, i) => verdicts[i] === 'ask');
  const reason = reasonOf(asked, before.destination);
  return askThenRun(request, state, reached, caller, next, vault, use, asked, questionVault, { ...before, label: before.label }, reason);
}

/** What agents did to the page in front of a web session; null when Conduit can't tell or the session is gone. */
function pageOf(state: GuardState, sessionId: string): AgentPage | null {
  try {
    return state.webManager.agentPage(sessionId);
  } catch {
    return null;
  }
}

interface PageAccess {
  /** Whether the page holds a secret this request could show or carry out. */
  reaches(page: AgentPage): boolean;
  /** Why the question asks, for the question's Why line (question-words.ts). */
  reason(page: AgentPage): PageReason;
  readonly denied: string;
  readonly nothing: string;
}

const READ_PAGE: PageAccess = {
  reaches: (page) => page.secretTyped || page.secretInAddress,
  reason: () => 'page_has_secret',
  denied: 'The user did not allow reading this page, which a secret was typed into.',
  nothing: NOT_READ,
};

/**
 * A page script reaches what the page keeps in memory, which no look at the page can see (a removed
 * field the page still holds, a copy of the value), so it asks on a page given a secret until a new
 * page loads, even once the page no longer shows the secret.
 */
const RUN_SCRIPT: PageAccess = {
  reaches: (page) => page.secretGiven || page.secretTyped || page.secretInAddress,
  reason: (page) => (page.secretGiven ? 'page_given_secret' : 'page_has_secret'),
  denied: 'The user did not allow a script on this page, which was given a secret.',
  nothing: 'Nothing was run.',
};

const READ_ADDRESS: PageAccess = { ...READ_PAGE, reaches: (page) => page.secretInAddress };

/** Input that could copy a page's text, or paste the clipboard, which may hold a secret of the session. */
function inputAccess(carriesOut: boolean, pastes: boolean): PageAccess {
  return {
    reaches: (page) => (carriesOut && page.secretTyped) || (pastes && page.anyPageHoldsSecret),
    reason: () => 'page_has_secret',
    denied: 'The user did not allow this input while a secret is typed into a web page: it could copy or paste that secret.',
    nothing: 'Nothing was sent to the page.',
  };
}

/** How a request reaches what a page holds; null for a request that reaches none of it. */
function pageAccessOf(request: GuardRequest): PageAccess | null {
  if (PAGE_SCRIPTS.has(request.type)) return RUN_SCRIPT;
  if (PAGE_READS.has(request.type)) return READ_PAGE;
  if (ADDRESS_READS.has(request.type)) return READ_ADDRESS;
  const payload = request.payload ?? {};
  const carriesOut = inputMayCarryOut(request.type, payload);
  const pastes = inputMayPaste(request.type, payload);
  return carriesOut || pastes ? inputAccess(carriesOut, pastes) : null;
}

/**
 * Runs a request that reads a page, or input that could carry page text out of it (to the clipboard
 * or a drag). A page a secret was typed into, or one whose address or title holds a value typed into
 * the page before it, is reached only after the user allows it; a page script marks the page first,
 * so a secret typed into it afterwards asks. The checks, the mark and the hand-off to `run` happen in
 * one synchronous turn.
 */
async function guardPage(
  request: GuardRequest,
  access: PageAccess,
  state: GuardState,
  caller: GuardCaller,
  reached: Reached,
  run: (request: GuardRequest) => Promise<IpcResponse>,
): Promise<IpcResponse> {
  const sessionId = sessionOf(request);
  const page = sessionId === null ? null : pageOf(state, sessionId);
  const proceed = () => {
    // The script's site is noted on file before it runs (script-residue.ts); a script that can't be noted does not run.
    if (sessionId !== null && request.type === 'WebSessionExecuteJs' && !markPage(state, sessionId, 'scripted')) {
      return Promise.resolve(errorResponse('WEB_ERROR', 'The page is gone, or Conduit could not note the script. Nothing was run.'));
    }
    return run(request);
  };
  if (sessionId === null || page === null || !access.reaches(page)) return proceed();

  const questionVault = reached.question();
  if (!questionVault) return errorResponse('VAULT_LOCKED', 'The vault is locked. Ask the user to unlock Conduit.');
  const detail = describeRequest(request, 'always-ask', {
    sessionName: (id) => state.mcpConnections.get(id)?.name ?? null,
    entryName: () => null,
  });
  caller.waiting?.();
  const answer = await state.approvalQueue.ask({
    kind: 'always_ask',
    vault: questionVault,
    agent_name: agentDisplayName(caller.agent),
    detail: { ...detail, reason: access.reason(page) },
  }, caller.signal);
  if (answer.choice === 'deny') {
    const note = answer.note ? ` Their note: ${answer.note}` : '';
    return errorResponse('APPROVAL_DENIED', `${access.denied}${note} ${access.nothing}`);
  }
  if (caller.signal?.aborted) {
    return errorResponse('CALLER_GONE', `The request's connection closed before the user answered. ${access.nothing}`);
  }
  if (pageOf(state, sessionId)?.key !== page.key) {
    return errorResponse('DESTINATION_CHANGED', `The page changed while waiting for the user. ${access.nothing}`);
  }
  return proceed();
}

export async function guardSecrets(
  request: GuardRequest,
  state: GuardState,
  next: Next,
  caller: GuardCaller,
  reached: Reached,
): Promise<IpcResponse> {
  const noRefField = NO_REFS[request.type];
  const noRefValue = noRefField ? request.payload?.[noRefField] : undefined;
  if (typeof noRefValue === 'string' && hasRefs(noRefValue)) {
    return errorResponse('SECRET_REF_ERROR', 'Secret refs cannot be used in page scripts. Use website_fill_input instead.');
  }

  const own = withoutGuardFields(request);
  // Before anything about the request is decided: whether pages still hold their secrets, and the limits on the page it reaches.
  await state.webManager.beforeAgentRequest(sessionOf(own));
  if (caller.signal?.aborted) {
    return errorResponse('CALLER_GONE', "The request's connection closed before it could run. Nothing was done.");
  }
  const access = pageAccessOf(own);
  const response = access !== null
    ? await guardPage(own, access, state, caller, reached, handOn(state, next))
    : await typeWhereAllowed(own, state, caller, next, reached);
  // Errors are scrubbed too: some may quote the substituted input.
  if (response.type === 'Success' && !SCRUBBED.has(request.type)) return response;
  return scrubVaults(state, reached).reduce((out, vault) => scrubbed(vault, out), response);
}

/**
 * The vault the request reached first, so its own values become refs it can type back, then every
 * other usable open vault: a session can show another vault's secret (one typed there after the
 * user allowed it), whichever vault is in front.
 */
function scrubVaults(state: GuardState, reached: Reached): GuardVault[] {
  const first = reached.reached().map(({ vault }) => vault);
  const others = (state.openVaults.list() as readonly { vault: unknown; lockReason?: unknown }[])
    .filter((o) => isUsable({ lockReason: o.lockReason, vault: o.vault as GuardVault }))
    .map((o) => o.vault as GuardVault)
    .filter((v) => !first.includes(v));
  return [...first, ...others];
}

/** Hides the stored secrets in a text that is about to be cut: once a value is cut in two, the scrub of the answer cannot find it. */
export function hidingSecrets(state: GuardState, reached: Reached): HideSecrets {
  return (text) => {
    try {
      return scrubVaults(state, reached).reduce((out, vault) => scrubber.scrub(vault, out), text);
    } catch {
      return '[withheld: Conduit could not check it for stored secrets]';
    }
  };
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
