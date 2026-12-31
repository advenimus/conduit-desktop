/**
 * IPC server for MCP communication.
 *
 * Port of src-tauri/src/ipc_server.rs
 *
 * Unix socket server that the conduit-mcp process connects to.
 * Accepts JSON-line requests, routes to the appropriate service, returns JSON-line responses.
 */

import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { linkFilePath, listenAddress, windowsLocalAppData } from '../services/agent-link/link-file.js';
import { newLinkKey } from '../services/agent-link/link-proof.js';
import { removeAgentLink, writeAgentLink } from '../services/agent-link/write-link.js';
import { linkGate } from './link-gate.js';
import { AppState } from '../services/state.js';
import { agentOpener, commandSessionRecord, openedByAgent, webSessionRecord, type SessionOrigin } from '../services/session-record.js';
import type { SshAuth } from '../services/ssh/client.js';
import { resolveSshAuth, resolveSshAuthSystem } from '../services/ssh/resolve-auth.js';
import type { RdpEngineConfig } from '../services/rdp/engine.js';
import type { ImageFormat } from '../services/rdp/framebuffer.js';
import { getSocketPath, isNamedPipe } from '../services/env-config.js';
import { listenAccess } from './listen-access.js';
import {
  openSshSession,
  openRdpSession,
  openVncSession,
  notifyRendererTabClosed,
} from './open-session.js';
import { TerminalError } from '../services/terminal/errors.js';
import {
  parseExecuteRequest,
  parseReadScreenRequest,
  parseSendKeysRequest,
} from './terminal-requests.js';
import { callerOf, conduitNameOf, externalAgentsRefusal, type ExternalAgentsDeps } from './external-agents.js';
import { gateExternalAgentCall, type ExternalAgentGateDeps } from './external-agent-gate.js';
import { sessionOf, typedLines, type TypedLine } from './typed-lines.js';
import { takenOverRefusal } from './taken-over.js';
import { riskyTurns } from '../services/ai/risky-turns.js';
import { secretCommandRefusal } from './secret-command.js';
import { handlerAsksItself, requestClass, requestRisk, savedCommandOf, savedCommandText } from './request-classes.js';
import { describeRequest, requestTargetId } from './request-detail.js';
import { gateChatCall, type ChatGateDeps } from './chat-call-gate.js';
import { callerLeft, type CallerLeft } from './caller-left.js';
import { replyStops } from '../services/chats/reply-stops.js';
import { toolCallPasses } from '../services/chats/tool-call-passes.js';
import { chatApprovals } from '../services/chats/chat-approvals.js';
import { requestAsset } from './request-asset.js';
import { answerCovers } from '../services/ai/answered-risk.js';
import { savedExternalAgentMode } from '../services/ai/approval-mode.js';
import { modeUnderLock } from '../services/ai/full-auto-lock.js';
import { agentSessionTokens } from '../services/agent-session-tokens.js';
import { currentChat, runAsCaller, runInSession, runWhileWanted } from '../services/request-caller.js';
import { fullAutoAllowed, readSettings } from '../ipc/settings.js';
import { actingSessionId, parseAgentIdentity } from './agent-requests.js';
import { errorResponse, successResponse, type IpcResponse } from './ipc-response.js';
import { lineMax, TOO_LARGE } from './line-limits.js';
import { LineReader } from '../services/agent-link/line-reader.js';
import { webUrlRefusal } from './web-urls.js';
import { guardSecrets, hidingSecrets, NOT_PASSWORD_FIELD, PASSWORD_FIELD_ONLY } from './secret-guard.js';
import { checkRequest } from './request-shapes.js';
import { logRequest } from './action-logging.js';
import { actionLoggingFor } from './action-logging-state.js';
import { noteAgentUse } from '../ipc/vault-trust.js';
import { guardInlineSecrets } from './inline-secret-guard.js';
import { listConnections } from './connection-list.js';
import { AGENT_TAB_EVENT, agentTabEvent } from './agent-tab-event.js';
import { handleSecretRequest, SECRET_REQUEST_TYPES } from './handlers/secrets.js';
import { handleKnowledgeRequest, KNOWLEDGE_REQUEST_TYPES } from './handlers/knowledge.js';
import { handleMemoryRequest, memoryCallerRefusal, MEMORY_REQUEST_TYPES } from './handlers/memory.js';
import { ENTRY_REQUEST_TYPES, handleEntryRequest } from './handlers/entries.js';
import { DOCUMENT_REQUEST_TYPES, handleDocumentRequest } from './handlers/documents.js';
import { CREDENTIAL_REQUEST_TYPES, handleCredentialRequest } from './handlers/credentials.js';
import { handleVncRequest, VNC_REQUEST_TYPES } from './handlers/vnc.js';
import { inRdpInputTurn } from './rdp-input-turns.js';
import { handleScheduledRequest, previewScheduledRequest, scheduledDeps, scheduleInQuestion, SCHEDULED_REQUEST_TYPES, withSchedule } from './handlers/scheduled.js';
import { openEntrySession } from './handlers/open-entry.js';
import { agentIdentityCheck, type TrustAsker } from './server-trust-question.js';
import { namesVault } from './session-vault.js';
import { chooseVaultInReach } from './chat-vault-reach.js';
import { chatReaches } from '../services/chats/chat-reach.js';
import { chatVaultActs } from '../services/chats/chat-vault-acts.js';
import { agentDisplayName } from './agent-names.js';
import type { ConduitVault } from '../services/vault/vault.js';
import type { WebTabInfo } from '../services/web/tab.js';
import { webOrigin } from '../services/web/script-residue.js';
import { entryNameIn, pairingRefusal, type RequestVault, type VaultResolution } from './request-vault.js';
import type { AgentIdentity } from './session-claims.js';
import { runWithAgentClaims } from './agent-sessions.js';
import { anotherChatRefusal } from './chat-sessions.js';

function terminalErrorResponse(e: unknown): IpcResponse {
  if (e instanceof TerminalError) return errorResponse(e.code, e.message);
  return errorResponse('TERMINAL_ERROR', String(e));
}

// Re-export getSocketPath for consumers that imported from this module
export { getSocketPath };

// ---------- Request handler ----------

const externalAgents: ExternalAgentsDeps = {
  allowExternalAgents: () => readSettings().allow_external_agents,
  tokens: agentSessionTokens,
};

const NO_VAULT_FOR_EXTERNAL_AGENTS =
  'No vault is open in Conduit. External agents can use Conduit\'s tools only while a vault is open; ask the user to open one.';

/** A local shell or a page an agent opens is of no vault: no vault's lock closes it while another vault stays open. */
function vaultlessOrigin(agent: AgentIdentity | null): SessionOrigin {
  return { vault: null, entryId: null, openedBy: agentOpener(agent) };
}

/**
 * A web session's tab as agents get it: without the icon image, which is for the app's tab bar, and
 * without the names in an untrusted certificate, which the server wrote and could word as instructions.
 * The warning gives only its site: a redirect could have put a typed secret in the rest of its address.
 */
function tabForAgent({ faviconImage: _image, certWarning, ...tab }: WebTabInfo) {
  return { ...tab, certWarning: certWarning && { origin: webOrigin(certWarning.url), error: certWarning.error } };
}

function sessionOpenedBy(state: AppState, sessionId: string, agent: AgentIdentity | null): boolean {
  return openedByAgent(state.mcpConnections.get(sessionId)?.origin.openedBy, agent);
}

type Reached = RequestVault<ConduitVault>;

const LINE_CHANGED = 'Something else was typed or sent in this session after it was checked. Nothing was sent. Read the screen, then try again.';

const NO_VAULT_FOR_CHATS = "No vault is open in Conduit. Conduit's tools can be used only while a vault is open; ask the user to open one.";

function chatGateDeps(state: AppState, agent: AgentIdentity | null, reached: Reached, savedCommand: string | null): ChatGateDeps {
  const external = externalAgentGateDeps(state, agent, reached, savedCommand);
  return {
    passes: toolCallPasses,
    classOf: external.classOf,
    riskyText: external.riskyText,
    inputs: external.inputs,
    questionVault: () => reached.question(),
    target: (request) => requestTargetId(request.type, request.payload ?? {}),
    asset: (request) => requestAsset(request.type, request.payload ?? {}, state.mcpConnections),
    rules: chatApprovals,
    describe: external.describe,
    asksItself: handlerAsksItself,
    lockedResponse: () => reached.locked(NO_VAULT_FOR_CHATS),
    queue: state.approvalQueue,
  };
}

function externalAgentGateDeps(state: AppState, agent: AgentIdentity | null, reached: Reached, savedCommand: string | null): ExternalAgentGateDeps {
  return {
    mode: () => modeUnderLock(savedExternalAgentMode(readSettings().external_agent_mode), fullAutoAllowed()),
    openVault: () => reached.question(),
    lockedResponse: () => reached.locked(NO_VAULT_FOR_EXTERNAL_AGENTS),
    classOf: (request) => requestClass(request, {
      isOwnSession: (id) => sessionOpenedBy(state, id, agent),
      savedCommand,
      typedBefore: typedLines.before(request, state),
    }),
    riskyText: (request) => requestRisk(request, savedCommand, typedLines.before(request, state))?.text ?? null,
    inputs: (request) => typedLines.inputs(request, state),
    describe: (request, toolClass) => withSchedule(
      describeRequest(request, toolClass, {
        sessionName: (id) => state.mcpConnections.get(id)?.name ?? null,
        entryName: (id) => entryNameIn(reached, id),
        savedCommand,
        typedBefore: typedLines.before(request, state),
      }),
      scheduleInQuestion(request, scheduledDeps(state, chatReaches.of(currentChat()?.id))),
    ),
    asksItself: handlerAsksItself,
    queue: state.approvalQueue,
  };
}

export async function handleRequest(
  request: { type: string; payload?: Record<string, unknown>; agent?: unknown; token?: unknown },
  state: AppState,
  /** Fires when the caller's connection closes. */
  signal?: AbortSignal,
  /** Tells the caller its call waits for the user's answer. */
  waiting?: () => void,
): Promise<IpcResponse> {
  // Before anything reads the request: only fields its shape names, each checked (request-shapes.ts).
  const checked = checkRequest(request);
  if ('refused' in checked) {
    // A program the switch keeps out hears only that, whatever it sent.
    const refused = externalAgentsRefusal(callerOf(request, externalAgents), externalAgents) ?? checked.refused;
    return logRequest({ type: String(request.type), payload: {}, agent: request.agent, token: request.token }, actionLoggingFor(state, externalAgents, null), async () => refused);
  }
  const valid = checked.ok;
  const left = callerLeft(valid, signal, { passes: toolCallPasses, stops: replyStops });
  // Chosen from the registry alone; a refusal names open vaults, so it is answered only after the switch check.
  const resolution = chooseVaultInReach<ConduitVault>(valid, state, chatReaches.of(toolCallPasses.chatOf(valid.token)?.id));
  const reached = resolution.kind === 'reached' ? resolution.vault : null;
  // Read once, for the log and every check: the run refuses when the entry holds another text by then.
  // A program the switch keeps out has nothing read for it.
  const admitted = externalAgentsRefusal(callerOf(valid, externalAgents), externalAgents) === null;
  const savedCommand = admitted ? savedCommandOf(valid, reached?.unlocked() ?? null) : null;
  const typedBefore = typedLines.before(valid, state);
  return logRequest(valid, actionLoggingFor(state, externalAgents, reached, { savedCommand, typedBefore }), () => answerRequest(valid, state, resolution, savedCommand, left, signal, waiting));
}

async function answerRequest(
  request: { type: string; payload?: Record<string, unknown>; agent?: unknown; token?: unknown },
  state: AppState,
  resolution: VaultResolution<ConduitVault>,
  savedCommand: string | null,
  left: CallerLeft,
  signal?: AbortSignal,
  waiting?: () => void,
): Promise<IpcResponse> {
  const caller = callerOf(request, externalAgents);
  const refusal = externalAgentsRefusal(caller, externalAgents);
  if (refusal) return refusal;

  const authState = state.authService?.getAuthState();

  // GetTierInfo is unauthenticated so the MCP server can always label its
  // analytics with the plan, even for local-mode users who have no profile.
  if (request.type === 'GetTierInfo') {
    const profile = authState?.profile;
    return successResponse({
      tier_name: profile?.tier?.name ?? 'free',
      // MCP builds before the quota removal treat a missing value as a 50/day cap.
      mcp_daily_quota: -1,
      authenticated: !!authState?.user,
    });
  }

  // Defense-in-depth: block MCP tool calls for tiers without mcp_enabled.
  // Free/Pro/Team all have mcp_enabled=true; local-mode users have no profile
  // so we allow them through here.
  if (authState?.profile && !authState.profile.tier?.features?.mcp_enabled) {
    return errorResponse('TIER_RESTRICTED', 'MCP access is not available on your plan');
  }

  if (resolution.kind === 'refused') return resolution.response;
  const reached = resolution.vault;
  const mismatch = pairingRefusal(request, state, reached);
  if (mismatch) return mismatch;
  // A scheduled chat call that could not run is refused before anyone is asked about it.
  const preview = previewScheduledRequest(request, scheduledDeps(state, chatReaches.of(toolCallPasses.chatOf(request.token)?.id)));
  if ('refused' in preview) return preview.refused;
  const memoryRefusal = memoryCallerRefusal(request.type, caller, toolCallPasses.chatOf(request.token), (chatId) => state.chatHost.isMemoryOff(chatId));
  if (memoryRefusal) return memoryRefusal;

  const agent = parseAgentIdentity(request.agent);
  const gate = { caller, agentName: conduitNameOf(request, externalAgents) ?? agentDisplayName(agent), connection: { stopped: signal, waiting } };
  /** `refusal`: checked again when the request's turn has come, after all that waited before it. */
  const dispatch = (r: { type: string; payload?: Record<string, unknown> }, refusal: () => IpcResponse | null) => {
    // A chat that acts in a vault uses it: a lock of that vault warns about the chat and pauses it.
    chatVaultActs.note(toolCallPasses.chatOf(request.token)?.id, reached.ref());
    // An agent acting in a trusted vault keeps its trust from ending for lack of use.
    noteAgentUse(reached.reached().map((v) => v.label.id));
    return typedLines.send(request, state, () => inRdpInputTurn(r, state, async () => refusal() ?? runWhileWanted(left, () => dispatchRequest(r, state, agent, reached, gate, savedCommand))));
  };
  // A chat that ended is told so by the chat gate rather than that the session is another chat's.
  const notOwner = toolCallPasses.ended(request.token) ? null : anotherChatRefusal(request, toolCallPasses.chatOf(request.token), state.mcpConnections);
  if (notOwner) return notOwner;
  // Before the user is asked about a call of a reply they stopped.
  const gone = left();
  if (gone) return gone;
  const inRiskyTurn = async (run: () => Promise<IpcResponse>): Promise<IpcResponse> => {
    const session = sessionOf(request, state);
    const risky = requestRisk(request, savedCommand, typedLines.before(request, state)) !== null;
    if (!session || !risky) return run();
    const answered = riskyTurns.callCameIn(session, toolCallPasses.chatOf(request.token)?.id);
    const endTurn = answered ?? (await riskyTurns.take(session, { stopped: signal, waits: waiting })).end;
    try {
      const refusal = answered ? null : externalAgentsRefusal(caller, externalAgents) ?? takenOverRefusal(request, state);
      return refusal ?? (await run());
    } finally {
      endTurn();
    }
  };
  return runAsCaller(caller, () => runInSession(actingSessionId(request.type, request.payload), () =>
    runWithAgentClaims(request, state, agent, () => inRiskyTurn(() =>
      gateChatCall(request, gate, chatGateDeps(state, agent, reached, savedCommand), () =>
        gateExternalAgentCall(request, gate, externalAgentGateDeps(state, agent, reached, savedCommand), () => {
          // The guard may wait for the user, and another request may type on the session's line meanwhile.
          const checked = typedLines.before(request, state);
          const inputs = typedLines.inputs(request, state);
          /** The count when the user was asked about a secret in the request or on its page; null while nobody was. */
          let guardAskedAt: number | null = null;
          const asking = () => {
            guardAskedAt = typedLines.inputs(request, state);
            waiting?.();
          };
          const riskOf = (line: TypedLine) => requestRisk(request, savedCommand, line)?.text ?? null;
          const send = async (r: { type: string; payload?: Record<string, unknown> }) => {
            const line = typedLines.before(request, state);
            const changed = (now: number): IpcResponse | null => {
              if (line === checked && now <= inputs) return null;
              // A question about a secret showed the line it goes into, or was about the page that holds it: any change to either counts.
              const seenOtherwise = guardAskedAt !== null && (line.text !== checked.text || now > guardAskedAt);
              const covered = answerCovers({ riskyText: riskOf(checked), inputs }, { riskyText: riskOf(line), inputs: now });
              return seenOtherwise || !covered ? errorResponse('COMMAND_CHANGED', LINE_CHANGED) : null;
            };
            const refused = (now: number) => left() ?? takenOverRefusal(request, state) ?? changed(now);
            return refused(typedLines.inputs(request, state))
              ?? secretCommandRefusal(request, r, line, () => requestRisk(request, savedCommand, line))
              ?? dispatch(r, () => refused(typedLines.inputs(request, state, { out: true })));
          };
          return guardSecrets(request, state, (guarded) => guardInlineSecrets(guarded, state, send, reached), { agent, signal, waiting: asking, typedBefore: checked }, reached);
        }),
      ),
    )),
  ));
}

async function dispatchRequest(
  request: { type: string; payload?: Record<string, unknown> },
  state: AppState,
  agent: AgentIdentity | null,
  reached: Reached,
  asker: TrustAsker,
  /** The text of the saved command the request runs, as it was checked. */
  savedCommand: string | null,
): Promise<IpcResponse> {
  if (SECRET_REQUEST_TYPES.has(request.type)) return handleSecretRequest(request, state, agent, reached);
  if (ENTRY_REQUEST_TYPES.has(request.type)) return handleEntryRequest(request, state, reached);
  if (DOCUMENT_REQUEST_TYPES.has(request.type)) return handleDocumentRequest(request, state, agent, reached);
  if (CREDENTIAL_REQUEST_TYPES.has(request.type)) return handleCredentialRequest(request, state, agent, reached, asker.connection?.stopped);
  if (KNOWLEDGE_REQUEST_TYPES.has(request.type)) return handleKnowledgeRequest(request, state, agent, reached);
  if (MEMORY_REQUEST_TYPES.has(request.type)) {
    const chat = currentChat();
    if (chat === null) return memoryCallerRefusal(request.type, 'outside', null)!;
    return handleMemoryRequest(request, state, chat, chatReaches.of(chat.id));
  }
  if (VNC_REQUEST_TYPES.has(request.type)) return handleVncRequest(request, state);
  if (SCHEDULED_REQUEST_TYPES.has(request.type)) return handleScheduledRequest(request, scheduledDeps(state, chatReaches.of(currentChat()?.id)));
  try {
    switch (request.type) {
      // ---- Terminal operations ----

      case 'TerminalWrite': {
        const { session_id, data } = request.payload as { session_id: string; data: number[] };
        try {
          await state.terminalManager.sendKeys(session_id, new Uint8Array(data), { waitMs: 0 });
          return successResponse({ success: true });
        } catch (e) {
          return terminalErrorResponse(e);
        }
      }

      case 'TerminalReadBuffer': {
        const { session_id, lines } = request.payload as { session_id: string; lines: number };
        try {
          const content = state.terminalManager.readBuffer(session_id, lines);
          return successResponse({ content });
        } catch (e) {
          return errorResponse('TERMINAL_ERROR', String(e));
        }
      }

      case 'TerminalExecute': {
        try {
          const { sessionId, request: exec } = parseExecuteRequest(request.payload);
          return successResponse(await state.terminalManager.execute(sessionId, exec, hidingSecrets(state, reached)));
        } catch (e) {
          return terminalErrorResponse(e);
        }
      }

      case 'TerminalSendKeys': {
        try {
          const { sessionId, data, waitMs, idleMs } = parseSendKeysRequest(request.payload);
          return successResponse(await state.terminalManager.sendKeys(sessionId, data, { waitMs, idleMs }, hidingSecrets(state, reached)));
        } catch (e) {
          return terminalErrorResponse(e);
        }
      }

      case 'TerminalReadScreen': {
        try {
          const { sessionId, lines } = parseReadScreenRequest(request.payload);
          const snapshot = await state.terminalManager.readScreen(sessionId, lines);
          return successResponse({
            content: snapshot.lines.join('\n'),
            total_lines: snapshot.totalLines,
            alternate_screen: snapshot.alternateScreen,
          });
        } catch (e) {
          return terminalErrorResponse(e);
        }
      }

      case 'LocalShellCreate': {
        const { shell_type, working_directory } = request.payload as {
          shell_type: string | null;
          working_directory?: string | null;
        };
        try {
          const sessionId = state.terminalManager.createLocalShell(shell_type, working_directory ?? null);
          state.terminalManager.startReading(sessionId);

          // Register in MCP connection registry
          const origin = vaultlessOrigin(agent);
          state.mcpConnections.register({
            session_id: sessionId,
            name: `Local Shell`,
            connection_type: 'local_shell',
            host: null,
            port: null,
            status: 'connected',
            created_at: Date.now(),
            origin,
          });

          // Notify renderer to create a tab for this MCP-created session; a chat's goes in that chat's tab
          const mainWindow = AppState.getInstance().getMainWindow();
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send(AGENT_TAB_EVENT, agentTabEvent({ sessionId, type: 'local_shell', title: 'Terminal' }, origin));
          }

          return successResponse({ session_id: sessionId });
        } catch (e) {
          return errorResponse('SHELL_ERROR', String(e));
        }
      }

      // ---- Connection operations ----

      case 'ConnectionList': {
        try {
          return successResponse(listConnections(state, agent, reached, namesVault(request.payload?.vault)));
        } catch (e) {
          return errorResponse('CONNECTION_ERROR', String(e));
        }
      }

      case 'ConnectionOpen': {
        const { connection_type, host, port, credential_id, username, password, private_key, ssh_auth_method } = request.payload as {
          connection_type: string;
          host: string;
          port: number;
          credential_id: string | null;
          username: string | null;
          password: string | null;
          private_key?: string | null;
          ssh_auth_method?: string | null;
        };

        if (connection_type === 'ssh') {
          try {
            let auth: SshAuth;

            if (credential_id) {
              // Resolve credential from vault
              const credVault = reached.unlocked();
              if (!credVault) return reached.locked('Vault is locked. Unlock it in the Conduit app first.');
              const cred = credVault.getCredential(credential_id);
              if (!cred) {
                return errorResponse('CREDENTIAL_NOT_FOUND', `Credential not found: ${credential_id}`);
              }
              auth = resolveSshAuth(cred, ssh_auth_method);
            } else if (username) {
              auth = resolveSshAuth({
                username,
                password: password || null,
                private_key: private_key || null,
              }, ssh_auth_method);
            } else {
              auth = resolveSshAuthSystem();
            }

            const name = `SSH ${host}`;
            const result = await openSshSession(state, {
              host,
              port: port ?? 22,
              auth,
              name,
              origin: { vault: reached.ref(), entryId: null, openedBy: agentOpener(agent) },
              checkIdentity: agentIdentityCheck(state, reached, asker, { tool: 'connection_open', target: name }),
            });
            return successResponse(result);
          } catch (e) {
            return errorResponse('SSH_ERROR', String(e));
          }
        }

        if (connection_type === 'rdp') {
          try {
            let rdpUsername = 'Administrator';
            let rdpPassword = '';
            let rdpDomain: string | undefined;

            if (credential_id) {
              const credVault = reached.unlocked();
              if (!credVault) return reached.locked('Vault is locked. Unlock it in the Conduit app first.');
              const cred = credVault.getCredential(credential_id);
              if (!cred) {
                return errorResponse('CREDENTIAL_NOT_FOUND', `Credential not found: ${credential_id}`);
              }
              rdpUsername = cred.username || 'Administrator';
              rdpPassword = cred.password || '';
              rdpDomain = cred.domain || undefined;
            } else if (username) {
              rdpUsername = username;
              rdpPassword = password || '';
            }

            const config: RdpEngineConfig = {
              host,
              port: port ?? 3389,
              username: rdpUsername,
              password: rdpPassword,
              domain: rdpDomain,
              width: 1920,
              height: 1080,
              enableNla: true,
              skipCertVerification: false,
            };

            const name = `RDP ${host}`;
            const result = await openRdpSession(state, {
              config,
              name,
              origin: { vault: reached.ref(), entryId: null, openedBy: agentOpener(agent) },
              checkIdentity: agentIdentityCheck(state, reached, asker, { tool: 'connection_open', target: name }),
            });
            return successResponse(result);
          } catch (e) {
            return errorResponse('RDP_ERROR', String(e));
          }
        }

        if (connection_type === 'vnc') {
          try {
            let vncPassword: string | undefined;
            let vncUsername: string | undefined;

            if (credential_id) {
              const credVault = reached.unlocked();
              if (!credVault) return reached.locked('Vault is locked. Unlock it in the Conduit app first.');
              const cred = credVault.getCredential(credential_id);
              if (!cred) {
                return errorResponse('CREDENTIAL_NOT_FOUND', `Credential not found: ${credential_id}`);
              }
              vncPassword = cred.password || undefined;
              vncUsername = cred.username || undefined;
            } else if (password) {
              vncPassword = password;
            }

            // Accept username from MCP request payload
            const reqUsername = (request.payload as { username?: string }).username;
            if (reqUsername) vncUsername = reqUsername;

            const result = await openVncSession(state, {
              host,
              port: port ?? 5900,
              password: vncPassword,
              username: vncUsername,
              name: `VNC ${host}`,
              origin: { vault: reached.ref(), entryId: null, openedBy: agentOpener(agent) },
            });
            return successResponse(result);
          } catch (e) {
            return errorResponse('VNC_ERROR', String(e));
          }
        }

        return errorResponse(
          'NOT_IMPLEMENTED',
          `Opening ${connection_type} connection to ${host}:${port} not yet implemented`,
        );
      }

      case 'ConnectionOpenEntry':
        return openEntrySession(request.payload ?? {}, state, agent, reached, asker);

      case 'ConnectionClose': {
        const { id } = request.payload as { id: string };
        try {
          await state.closeSessions([id]);
          return successResponse({ success: true });
        } catch (e) {
          return errorResponse('CLOSE_ERROR', String(e));
        }
      }

      // ---- Web operations ----

      case 'WebSessionCreate': {
        const { url, user_agent } = request.payload as { url: string; user_agent: string | null };
        const refusedUrl = webUrlRefusal(url);
        if (refusedUrl) return refusedUrl;
        try {
          // No tab shows it, so it opens in the hidden session host at a default size. The WebView2
          // helper draws inside the main window, so a page opened with no window always uses Chromium.
          const sessionId = state.webManager.createSession(url, user_agent ?? undefined, undefined, undefined, 'chromium');
          state.mcpConnections.register(webSessionRecord(sessionId, url, vaultlessOrigin(agent)));
          await state.webManager.createWebview(sessionId, 0, 0, 800, 600, { shown: false });
          return successResponse({ session_id: sessionId });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionClose': {
        const { session_id } = request.payload as { session_id: string };
        try {
          state.webManager.closeSession(session_id);
          notifyRendererTabClosed(session_id);
          return successResponse({ success: true });
        } catch (e) {
          return errorResponse('NOT_FOUND', String(e));
        }
      }

      case 'WebSessionNavigate': {
        const { session_id, url, wait_until } = request.payload as {
          session_id: string;
          url: string;
          wait_until?: 'load' | 'domcontentloaded' | 'networkidle';
        };
        const refusedUrl = webUrlRefusal(url);
        if (refusedUrl) return refusedUrl;
        try {
          await state.webManager.navigate(session_id, url, wait_until ?? 'load');
          return successResponse({ success: true });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionGetUrl': {
        const { session_id } = request.payload as { session_id: string };
        try {
          const url = state.webManager.getUrl(session_id);
          return successResponse({ url });
        } catch (e) {
          return errorResponse('NOT_FOUND', String(e));
        }
      }

      case 'WebSessionGetTitle': {
        const { session_id } = request.payload as { session_id: string };
        try {
          const title = state.webManager.getTitle(session_id);
          return successResponse({ title: title ?? '' });
        } catch (e) {
          return errorResponse('NOT_FOUND', String(e));
        }
      }

      case 'WebSessionScreenshot': {
        const { session_id, format, quality, max_width } = request.payload as {
          session_id: string;
          full_page: boolean;
          format: string | null;
          quality: number | null;
          max_width: number | null;
        };
        try {
          // Capture viewport dimensions atomically with the frame so callers don't
          // need a separate WebSessionGetDimensions round-trip.
          const viewport = state.webManager.getViewportDimensions(session_id);
          const result = await state.webManager.screenshot(
            session_id,
            (format || 'png') as 'png' | 'jpeg',
            quality ?? 85,
            max_width ?? undefined,
          );
          return successResponse({
            image: result.image,
            image_width: result.imageWidth,
            image_height: result.imageHeight,
            viewport_width: viewport.width,
            viewport_height: viewport.height,
          });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionReadContent': {
        const { session_id, selector, format } = request.payload as {
          session_id: string;
          selector: string | null;
          format: string;
        };
        try {
          const content = await state.webManager.readContent(
            session_id,
            selector ?? undefined,
            format,
          );
          return successResponse({ content });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionClick': {
        const { session_id, x, y, button, double_click } = request.payload as {
          session_id: string; x: number; y: number; button: string; double_click: boolean;
        };
        try {
          state.webManager.click(session_id, x, y, (button || 'left') as 'left' | 'right' | 'middle', double_click ?? false);
          return successResponse({ success: true });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionType': {
        const { session_id, text } = request.payload as { session_id: string; text: string };
        try {
          await state.webManager.typeText(session_id, text);
          return successResponse({ success: true });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionSendKey': {
        const { session_id, key, modifiers, action } = request.payload as {
          session_id: string; key: string; modifiers: string[]; action: string;
        };
        try {
          state.webManager.sendKey(session_id, key, modifiers ?? [], (action || 'press') as 'press' | 'down' | 'up');
          return successResponse({ success: true });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionMouseMove': {
        const { session_id, x, y } = request.payload as { session_id: string; x: number; y: number };
        try {
          state.webManager.mouseMove(session_id, x, y);
          return successResponse({ success: true });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionMouseDrag': {
        const { session_id, from_x, from_y, to_x, to_y, button } = request.payload as {
          session_id: string; from_x: number; from_y: number; to_x: number; to_y: number; button: string;
        };
        try {
          state.webManager.mouseDrag(session_id, from_x, from_y, to_x, to_y, (button || 'left') as 'left' | 'right' | 'middle');
          return successResponse({ success: true });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionMouseScroll': {
        const { session_id, x, y, delta_x, delta_y } = request.payload as {
          session_id: string; x: number; y: number; delta_x: number; delta_y: number;
        };
        try {
          state.webManager.mouseScroll(session_id, x, y, delta_x ?? 0, delta_y ?? 0);
          return successResponse({ success: true });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionGetDimensions': {
        const { session_id } = request.payload as { session_id: string };
        try {
          const dims = state.webManager.getViewportDimensions(session_id);
          return successResponse({ width: dims.width, height: dims.height });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionClickElement': {
        const { session_id, selector } = request.payload as { session_id: string; selector: string };
        try {
          const clicked = await state.webManager.clickElement(session_id, selector);
          return successResponse({ success: true, clicked });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionFillInput': {
        const { session_id, selector, value } = request.payload as {
          session_id: string; selector: string; value: string;
        };
        try {
          const filled = await state.webManager.fillInput(session_id, selector, value, request.payload?.[PASSWORD_FIELD_ONLY] === true);
          if (filled === 'not_password') return errorResponse(NOT_PASSWORD_FIELD, 'The field is not a password field. Nothing was typed.');
          return successResponse({ success: true, filled });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionGetElements': {
        const { session_id } = request.payload as { session_id: string };
        try {
          const elements = await state.webManager.getInteractiveElements(session_id, hidingSecrets(state, reached));
          return successResponse({ elements });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionExecuteJs': {
        const { session_id, code } = request.payload as { session_id: string; code: string };
        try {
          const result = await state.webManager.executeJs(session_id, code);
          return successResponse({ result: result !== undefined ? result : null });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionCreateTab': {
        const { session_id, url } = request.payload as { session_id: string; url?: string };
        const refusedUrl = url === undefined || url === null || url === '' ? null : webUrlRefusal(url);
        if (refusedUrl) return refusedUrl;
        try {
          const tabId = state.webManager.createTab(session_id, url || undefined);
          return successResponse({ tab_id: tabId });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionCloseTab': {
        const { session_id, tab_id } = request.payload as { session_id: string; tab_id: string };
        try {
          const result = state.webManager.closeTab(session_id, tab_id);
          return successResponse(result);
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionSwitchTab': {
        const { session_id, tab_id } = request.payload as { session_id: string; tab_id: string };
        try {
          state.webManager.switchTab(session_id, tab_id);
          return successResponse(null);
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionGoBack': {
        const { session_id } = request.payload as { session_id: string };
        try {
          state.webManager.goBack(session_id);
          return successResponse(null);
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionGoForward': {
        const { session_id } = request.payload as { session_id: string };
        try {
          state.webManager.goForward(session_id);
          return successResponse(null);
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionReload': {
        const { session_id } = request.payload as { session_id: string };
        try {
          state.webManager.reload(session_id);
          return successResponse(null);
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      case 'WebSessionGetTabs': {
        const { session_id } = request.payload as { session_id: string };
        try {
          const { tabs, activeTabId } = state.webManager.getTabList(session_id);
          return successResponse({ tabs: tabs.map(tabForAgent), active_tab_id: activeTabId });
        } catch (e) {
          return errorResponse('WEB_ERROR', String(e));
        }
      }

      // ---- RDP operations ----

      case 'RdpScreenshot': {
        const { connection_id, format, quality, region, max_width } = request.payload as {
          connection_id: string;
          format: string;
          quality: number;
          region: [number, number, number, number] | null;
          max_width: number | null;
        };
        try {
          const session = state.rdpManager.get(connection_id);
          if (!session) return errorResponse('NOT_FOUND', `RDP session not found: ${connection_id}`);
          if (!session.isConnected()) return errorResponse('NOT_CONNECTED', 'RDP session not connected');

          const fmt: ImageFormat = format === 'jpeg'
            ? { type: 'jpeg', quality: quality ?? 85 }
            : { type: 'png' };

          const mw = max_width ?? undefined;
          // Capture native dimensions atomically with the frame so callers don't
          // need a separate RdpGetDimensions round-trip (which can race a resize).
          const nativeDims = session.getDimensions();
          let result: { buffer: Buffer; width: number; height: number };
          if (region) {
            result = await session.screenshotRegion(region[0], region[1], region[2], region[3], fmt, mw);
          } else {
            result = await session.screenshot(fmt, mw);
          }
          return successResponse({
            image: result.buffer.toString('base64'),
            image_width: result.width,
            image_height: result.height,
            native_width: nativeDims.width,
            native_height: nativeDims.height,
          });
        } catch (e) {
          return errorResponse('RDP_ERROR', String(e));
        }
      }

      case 'RdpClick': {
        const { connection_id, x, y, button, double_click } = request.payload as {
          connection_id: string;
          x: number;
          y: number;
          button: string;
          double_click: boolean;
        };
        try {
          const session = state.rdpManager.get(connection_id);
          if (!session) return errorResponse('NOT_FOUND', `RDP session not found: ${connection_id}`);
          if (!session.isConnected()) return errorResponse('NOT_CONNECTED', 'RDP session not connected');

          const btn = (button || 'left') as 'left' | 'right' | 'middle';
          if (double_click) {
            session.mouseDoubleClick(x, y, btn);
          } else {
            session.mouseClick(x, y, btn);
          }
          return successResponse({ success: true });
        } catch (e) {
          return errorResponse('RDP_ERROR', String(e));
        }
      }

      case 'RdpType': {
        const { connection_id, text, delay_ms } = request.payload as {
          connection_id: string;
          text: string;
          delay_ms: number;
        };
        try {
          const session = state.rdpManager.get(connection_id);
          if (!session) return errorResponse('NOT_FOUND', `RDP session not found: ${connection_id}`);
          if (!session.isConnected()) return errorResponse('NOT_CONNECTED', 'RDP session not connected');

          await session.typeText(text, delay_ms ?? 20);
          return successResponse({ success: true });
        } catch (e) {
          return errorResponse('RDP_ERROR', String(e));
        }
      }

      case 'RdpSendKey': {
        const { connection_id, key, modifiers, action } = request.payload as {
          connection_id: string;
          key: string;
          modifiers: string[];
          action: string;
        };
        try {
          const session = state.rdpManager.get(connection_id);
          if (!session) return errorResponse('NOT_FOUND', `RDP session not found: ${connection_id}`);
          if (!session.isConnected()) return errorResponse('NOT_CONNECTED', 'RDP session not connected');

          const act = action || 'press';
          if (act === 'down') {
            const code = keyNameToDomCode(key);
            session.keyDown(key, code, modifiers || []);
          } else if (act === 'up') {
            const code = keyNameToDomCode(key);
            session.keyUp(key, code);
          } else {
            // "press" — full press+release with modifiers
            session.sendKey(key, modifiers || []);
          }
          return successResponse({ success: true });
        } catch (e) {
          return errorResponse('RDP_ERROR', String(e));
        }
      }

      case 'RdpMouseMove': {
        const { connection_id, x, y } = request.payload as {
          connection_id: string;
          x: number;
          y: number;
        };
        try {
          const session = state.rdpManager.get(connection_id);
          if (!session) return errorResponse('NOT_FOUND', `RDP session not found: ${connection_id}`);
          if (!session.isConnected()) return errorResponse('NOT_CONNECTED', 'RDP session not connected');

          session.mouseMove(x, y);
          return successResponse({ success: true });
        } catch (e) {
          return errorResponse('RDP_ERROR', String(e));
        }
      }

      case 'RdpMouseDrag': {
        const { connection_id, from_x, from_y, to_x, to_y, button } = request.payload as {
          connection_id: string;
          from_x: number;
          from_y: number;
          to_x: number;
          to_y: number;
          button: string;
        };
        try {
          const session = state.rdpManager.get(connection_id);
          if (!session) return errorResponse('NOT_FOUND', `RDP session not found: ${connection_id}`);
          if (!session.isConnected()) return errorResponse('NOT_CONNECTED', 'RDP session not connected');

          const btn = (button || 'left') as 'left' | 'right' | 'middle';
          session.mouseDrag(from_x, from_y, to_x, to_y, btn);
          return successResponse({ success: true });
        } catch (e) {
          return errorResponse('RDP_ERROR', String(e));
        }
      }

      case 'RdpGetDimensions': {
        const { connection_id } = request.payload as { connection_id: string };
        try {
          const session = state.rdpManager.get(connection_id);
          if (!session) return errorResponse('NOT_FOUND', `RDP session not found: ${connection_id}`);
          if (!session.isConnected()) return errorResponse('NOT_CONNECTED', 'RDP session not connected');

          const dims = session.getDimensions();
          return successResponse({ width: dims.width, height: dims.height });
        } catch (e) {
          return errorResponse('RDP_ERROR', String(e));
        }
      }

      case 'RdpMouseScroll': {
        const { connection_id, x, y, delta, vertical } = request.payload as {
          connection_id: string;
          x: number;
          y: number;
          delta: number;
          vertical: boolean;
        };
        try {
          const session = state.rdpManager.get(connection_id);
          if (!session) return errorResponse('NOT_FOUND', `RDP session not found: ${connection_id}`);
          if (!session.isConnected()) return errorResponse('NOT_CONNECTED', 'RDP session not connected');

          session.mouseScroll(x, y, delta, vertical ?? true);
          return successResponse({ success: true });
        } catch (e) {
          return errorResponse('RDP_ERROR', String(e));
        }
      }

      case 'RdpResize': {
        const { connection_id, width, height } = request.payload as {
          connection_id: string;
          width: number;
          height: number;
        };
        try {
          const session = state.rdpManager.get(connection_id);
          if (!session) return errorResponse('NOT_FOUND', `RDP session not found: ${connection_id}`);
          if (!session.isConnected()) return errorResponse('NOT_CONNECTED', 'RDP session not connected');

          await session.resize(width, height);
          const dims = session.getDimensions();
          return successResponse({ width: dims.width, height: dims.height });
        } catch (e) {
          return errorResponse('RDP_ERROR', String(e));
        }
      }

      // ---- Command operations ----

      case 'CommandExecute': {
        const { entry_id, timeout_ms } = request.payload as { entry_id: string; timeout_ms: number };
        const vault = reached.unlocked();
        if (!vault) return reached.locked('Vault is locked');

        try {
          const entry = vault.getEntry(entry_id);
          if (!entry) {
            return errorResponse('NOT_FOUND', 'Entry not found');
          }
          if (entry.entry_type !== 'command') {
            return errorResponse('INVALID_TYPE', 'Entry is not a command type');
          }

          const config = (entry.config ?? {}) as {
            command: string;
            args?: string;
            workingDir?: string;
            shell?: string;
            timeout?: number;
            runAsMode: 'credential' | 'current';
            guiApp?: boolean;
          };

          if (!config.command) {
            return errorResponse('INVALID_CONFIG', 'No command configured');
          }
          if (savedCommandText(config) !== savedCommand) {
            return errorResponse('COMMAND_CHANGED', 'This saved command changed after it was checked. Nothing was run. Run it again to use the new command.');
          }

          let credential: { username: string; password: string; domain?: string } | undefined;
          if (config.runAsMode === 'credential') {
            const cred = vault.resolveCredential(entry_id);
            if (cred?.username && cred?.password) {
              credential = {
                username: cred.username,
                password: cred.password,
                domain: cred.domain ?? undefined,
              };
            } else {
              return errorResponse('CREDENTIAL_MISSING', 'No credential configured for run-as-user mode');
            }
          }

          const sessionId = `mcp-cmd-${randomUUID()}`;
          state.mcpConnections.register(commandSessionRecord(sessionId, entry.name, { vault: reached.ref(), entryId: entry_id, openedBy: agentOpener(agent) }));
          try {
            const session = state.commandExecutor.execute(sessionId, config, credential);

            // Wait for completion with timeout
            const result = await new Promise<{ output: string; exit_code: number | null; timed_out: boolean }>((resolve, reject) => {
              const timer = setTimeout(() => {
                session.cancel();
                resolve({
                  output: session.getOutput(),
                  exit_code: null,
                  timed_out: true,
                });
              }, timeout_ms || 300000);

              session.on('exit', (code: number) => {
                clearTimeout(timer);
                resolve({
                  output: session.getOutput(),
                  exit_code: code,
                  timed_out: session.status === 'timeout',
                });
              });

              session.on('error', (err: string) => {
                clearTimeout(timer);
                reject(new Error(err));
              });

              // If already exited (e.g., GUI app), resolve immediately
              if (!session.isRunning) {
                clearTimeout(timer);
                resolve({
                  output: session.getOutput(),
                  exit_code: session.exitCode,
                  timed_out: false,
                });
              }
            });

            // Cleanup
            state.commandExecutor.close(sessionId);

            return successResponse(result);
          } finally {
            state.mcpConnections.delete(sessionId);
          }
        } catch (e) {
          return errorResponse('COMMAND_ERROR', String(e));
        }
      }

      default:
        return errorResponse('UNKNOWN_REQUEST', `Unknown request type: ${request.type}`);
    }
  } catch (e) {
    return errorResponse('INTERNAL_ERROR', `Unexpected error: ${e}`);
  }
}

// ---------- Key name to DOM code mapping ----------

/**
 * Map MCP key names (e.g., "Enter", "a", "F1") to DOM KeyboardEvent.code strings
 * (e.g., "Enter", "KeyA", "F1") for use with RDP/VNC keyDown/keyUp.
 */
function keyNameToDomCode(key: string): string {
  // Single characters map to Key{Upper} or Digit{N}
  if (key.length === 1) {
    const c = key;
    if (c >= 'a' && c <= 'z') return `Key${c.toUpperCase()}`;
    if (c >= 'A' && c <= 'Z') return `Key${c}`;
    if (c >= '0' && c <= '9') return `Digit${c}`;
    // Punctuation — best-effort map
    const PUNCT: Record<string, string> = {
      '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight',
      '\\': 'Backslash', ';': 'Semicolon', "'": 'Quote', '`': 'Backquote',
      ',': 'Comma', '.': 'Period', '/': 'Slash', ' ': 'Space',
    };
    return PUNCT[c] || 'Space';
  }

  // Named keys — map to DOM code strings
  const NAMED: Record<string, string> = {
    'Enter': 'Enter', 'Return': 'Enter',
    'Backspace': 'Backspace', 'Tab': 'Tab',
    'Escape': 'Escape', 'Esc': 'Escape',
    'Space': 'Space',
    'Delete': 'Delete', 'Insert': 'Insert',
    'Home': 'Home', 'End': 'End',
    'PageUp': 'PageUp', 'PageDown': 'PageDown',
    'ArrowLeft': 'ArrowLeft', 'ArrowRight': 'ArrowRight',
    'ArrowUp': 'ArrowUp', 'ArrowDown': 'ArrowDown',
    'Left': 'ArrowLeft', 'Right': 'ArrowRight',
    'Up': 'ArrowUp', 'Down': 'ArrowDown',
    'CapsLock': 'CapsLock', 'NumLock': 'NumLock', 'ScrollLock': 'ScrollLock',
    'PrintScreen': 'PrintScreen', 'Pause': 'Pause',
    'F1': 'F1', 'F2': 'F2', 'F3': 'F3', 'F4': 'F4',
    'F5': 'F5', 'F6': 'F6', 'F7': 'F7', 'F8': 'F8',
    'F9': 'F9', 'F10': 'F10', 'F11': 'F11', 'F12': 'F12',
    'Control': 'ControlLeft', 'Ctrl': 'ControlLeft',
    'Alt': 'AltLeft', 'Shift': 'ShiftLeft',
    'Meta': 'MetaLeft', 'Win': 'MetaLeft', 'Super': 'MetaLeft',
  };
  return NAMED[key] || key;
}

// ---------- Client handler ----------

/** Sent before the response when a call waits for the user; MCP builds that know it stop timing the call. */
export const WAITING_LINE = `${JSON.stringify({ type: 'Waiting' })}\n`;

function handleClient(socket: net.Socket, state: AppState, linkKey: string): void {
  const reader = new LineReader();
  let handled = false;
  const step = linkGate(linkKey);
  const closed = new AbortController();
  socket.on('close', () => closed.abort());
  // Decode as a stream so multi-byte characters split across chunks stay intact.
  socket.setEncoding('utf8');

  let lines = 0;
  const refuseTooLarge = () => {
    handled = true;
    socket.end(JSON.stringify(TOO_LARGE) + '\n');
  };

  socket.on('data', (chunk) => {
    if (handled) return;
    for (const line of reader.push(chunk.toString())) {
      if (line.length > lineMax(lines)) return refuseTooLarge();
      lines += 1;
      const next = step(line);
      if (next.kind === 'answer') {
        socket.write(next.line);
        continue;
      }
      handled = true;
      if (next.kind === 'refuse') {
        socket.end(JSON.stringify(next.response) + '\n');
        return;
      }
      runRequest(socket, state, next.request as { type: string; payload?: Record<string, unknown> }, closed.signal);
      return;
    }
    if (reader.pendingLength > lineMax(lines)) refuseTooLarge();
  });

  socket.on('error', (err) => {
    console.error('[ipc-server] Client socket error:', err.message);
  });
}

function runRequest(socket: net.Socket, state: AppState, request: { type: string; payload?: Record<string, unknown> }, closed: AbortSignal): void {
  const start = Date.now();
  console.log(`[ipc-server] Request: ${request.type}`);

  const waiting = () => {
    if (!socket.destroyed) socket.write(WAITING_LINE);
  };

  handleRequest(request, state, closed, waiting)
    .then((response) => {
      const durationMs = Date.now() - start;
      if (response.type === 'Error') {
        const err = response.payload as { code: string; message: string };
        console.error(`[ipc-server] ${request.type} ERROR (${durationMs}ms): [${err.code}] ${err.message}`);
      } else {
        console.log(`[ipc-server] ${request.type} OK (${durationMs}ms)`);
      }
      socket.write(JSON.stringify(response) + '\n');
      socket.end();
    })
    .catch((e) => {
      const durationMs = Date.now() - start;
      console.error(`[ipc-server] ${request.type} UNHANDLED ERROR (${durationMs}ms):`, e);
      const response = errorResponse('HANDLER_ERROR', String(e));
      socket.write(JSON.stringify(response) + '\n');
      socket.end();
    });
}

// ---------- Start server ----------

let serverInstance: { server: net.Server; linkFile: string; key: string } | null = null;

/** Makes the socket owner-only and writes the link the helper checks; a failure stops the server. */
function announce(listenAt: string, linkFile: string, key: string): void {
  const access = listenAccess(listenAt);
  if (access.ownerOnlyMode !== null) {
    try {
      fs.chmodSync(listenAt, access.ownerOnlyMode);
    } catch (e) {
      throw new Error(`Could not make the agent socket private to this user: ${(e as Error).message}`);
    }
  }
  writeAgentLink(linkFile, { address: listenAt, key });
}

export async function startIpcServer(): Promise<void> {
  const address = getSocketPath();
  const key = newLinkKey();
  // On Windows a new pipe name each start, so no other account can hold the name before the app does.
  const listenAt = listenAddress(address, randomBytes(16).toString('hex'));
  const linkFile = linkFilePath(address, windowsLocalAppData(process.env, os.homedir()));

  if (!isNamedPipe(listenAt)) {
    fs.mkdirSync(path.dirname(listenAt), { recursive: true, mode: 0o700 });
    if (fs.existsSync(listenAt)) {
      fs.unlinkSync(listenAt);
    }
  }

  const state = AppState.getInstance();

  return new Promise<void>((resolve, reject) => {
    const server = net.createServer((socket) => {
      handleClient(socket, state, key);
    });

    server.on('error', (err) => {
      console.error('[ipc-server] Server error:', err);
      reject(err);
    });

    server.listen(listenAccess(listenAt).options, () => {
      try {
        announce(listenAt, linkFile, key);
      } catch (e) {
        server.close();
        reject(e);
        return;
      }
      console.log(`[ipc-server] Listening on ${listenAt}`);
      serverInstance = { server, linkFile, key };
      resolve();
    });
  });
}

export function stopIpcServer(): void {
  if (!serverInstance) return;
  const { server, linkFile, key } = serverInstance;
  serverInstance = null;
  server.close();
  try {
    removeAgentLink(linkFile, key);
  } catch (e) {
    console.warn(`[ipc-server] Could not remove the agent link: ${(e as Error).message}`);
  }
}
