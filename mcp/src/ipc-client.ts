/**
 * IPC client for communicating with the main Conduit Electron app.
 *
 * Port of crates/conduit-mcp/src/client.rs
 *
 * Connects via Unix socket, sends JSON-line requests, reads JSON-line responses.
 */

import net from 'node:net';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mayAskBeforeTyping } from './secret-typing-wait.js';
import { vaultArg } from './tools/vault-param.js';
import { readAgentLink } from './agent-link/read-link.js';
import { helloLine, helperProof, newChallenge, readAnswer } from './agent-link/link-proof.js';
import { LineReader } from './agent-link/line-reader.js';

/** How long a request waits for the app's answer, unless the app says the user is being asked. */
export const REQUEST_TIMEOUT_MS = 30_000;
/** A slow server may take longer than that to let a login in, and the app closes a connection its caller gave up on. */
const OPEN_TIMEOUT_MS = 120_000;

// ---------- IPC Protocol Types ----------

export type IpcRequest =
  | { type: 'TerminalWrite'; payload: { session_id: string; data: number[] } & VaultField }
  | { type: 'TerminalReadBuffer'; payload: { session_id: string; lines: number } }
  | { type: 'TerminalExecute'; payload: { session_id: string; command: string; timeout_ms: number; shell: string } & VaultField }
  | { type: 'TerminalSendKeys'; payload: { session_id: string; data: number[]; wait_ms: number; idle_ms?: number } & VaultField }
  | { type: 'TerminalReadScreen'; payload: { session_id: string; lines: number } }
  | { type: 'LocalShellCreate'; payload: { shell_type: string | null; working_directory: string | null } }
  | { type: 'CredentialList'; payload: VaultField }
  | { type: 'CredentialGet'; payload: { id: string; reveal?: boolean; purpose?: string } & VaultField }
  | { type: 'CredentialCreate'; payload: { name: string; username: string | null; password: string | null; domain: string | null; private_key: string | null; tags: string[]; credential_type?: string | null; public_key?: string | null; fingerprint?: string | null; totp_secret?: string | null; totp_issuer?: string | null; totp_label?: string | null } & VaultField }
  | { type: 'CredentialDelete'; payload: { id: string } & VaultField }
  | { type: SecretRequestType; payload: Record<string, unknown> }
  | { type: KbRequestType; payload: Record<string, unknown> }
  | { type: MemoryRequestType; payload: Record<string, unknown> }
  | { type: ScheduledRequestType; payload: Record<string, unknown> }
  | { type: 'ConnectionList'; payload: VaultField }
  | { type: 'ConnectionOpen'; payload: { connection_type: string; host: string; port: number; credential_id: string | null; username: string | null; password: string | null; ssh_auth_method?: string | null } & VaultField }
  | { type: 'ConnectionOpenEntry'; payload: { entry_id: string; ssh_auth_method: string | null } & VaultField }
  | { type: 'ConnectionClose'; payload: { id: string } }
  | { type: 'RdpScreenshot'; payload: { connection_id: string; format: string; quality: number; region: [number, number, number, number] | null; max_width: number | null } }
  | { type: 'RdpClick'; payload: { connection_id: string; x: number; y: number; button: string; double_click: boolean } }
  | { type: 'RdpType'; payload: { connection_id: string; text: string; delay_ms: number } & VaultField }
  | { type: 'RdpSendKey'; payload: { connection_id: string; key: string; modifiers: string[]; action: string } }
  | { type: 'RdpMouseMove'; payload: { connection_id: string; x: number; y: number } }
  | { type: 'RdpMouseDrag'; payload: { connection_id: string; from_x: number; from_y: number; to_x: number; to_y: number; button: string } }
  | { type: 'RdpGetDimensions'; payload: { connection_id: string } }
  | { type: 'RdpMouseScroll'; payload: { connection_id: string; x: number; y: number; delta: number; vertical: boolean } }
  | { type: 'RdpResize'; payload: { connection_id: string; width: number; height: number } }
  | { type: 'VncScreenshot'; payload: { connection_id: string; format: string; quality: number; max_width: number | null } }
  | { type: 'VncClick'; payload: { connection_id: string; x: number; y: number; button: string; double_click: boolean } }
  | { type: 'VncType'; payload: { connection_id: string; text: string } & VaultField }
  | { type: 'VncSendKey'; payload: { connection_id: string; key: string; modifiers: string[]; action: string } }
  | { type: 'VncMouseMove'; payload: { connection_id: string; x: number; y: number } }
  | { type: 'VncGetDimensions'; payload: { connection_id: string } }
  | { type: 'VncMouseScroll'; payload: { connection_id: string; x: number; y: number; delta: number; vertical: boolean } }
  | { type: 'VncMouseDrag'; payload: { connection_id: string; from_x: number; from_y: number; to_x: number; to_y: number; button: string } }
  | { type: 'WebSessionCreate'; payload: { url: string; user_agent: string | null } }
  | { type: 'WebSessionClose'; payload: { session_id: string } }
  | { type: 'WebSessionNavigate'; payload: { session_id: string; url: string; wait_until?: 'load' | 'domcontentloaded' | 'networkidle' } }
  | { type: 'WebSessionGetUrl'; payload: { session_id: string } }
  | { type: 'WebSessionGetTitle'; payload: { session_id: string } }
  | { type: 'WebSessionScreenshot'; payload: { session_id: string; full_page: boolean; format: string | null; quality: number | null; max_width: number | null } }
  | { type: 'WebSessionReadContent'; payload: { session_id: string; selector: string | null; format: string } }
  | { type: 'WebSessionClick'; payload: { session_id: string; x: number; y: number; button: string; double_click: boolean } }
  | { type: 'WebSessionType'; payload: { session_id: string; text: string } & VaultField }
  | { type: 'WebSessionSendKey'; payload: { session_id: string; key: string; modifiers: string[]; action: string } }
  | { type: 'WebSessionMouseMove'; payload: { session_id: string; x: number; y: number } }
  | { type: 'WebSessionMouseDrag'; payload: { session_id: string; from_x: number; from_y: number; to_x: number; to_y: number; button: string } }
  | { type: 'WebSessionMouseScroll'; payload: { session_id: string; x: number; y: number; delta_x: number; delta_y: number } }
  | { type: 'WebSessionGetDimensions'; payload: { session_id: string } }
  | { type: 'WebSessionClickElement'; payload: { session_id: string; selector: string } }
  | { type: 'WebSessionFillInput'; payload: { session_id: string; selector: string; value: string } & VaultField }
  | { type: 'WebSessionGetElements'; payload: { session_id: string } }
  | { type: 'WebSessionExecuteJs'; payload: { session_id: string; code: string } }
  | { type: 'WebSessionCreateTab'; payload: { session_id: string; url?: string } }
  | { type: 'WebSessionCloseTab'; payload: { session_id: string; tab_id: string } }
  | { type: 'WebSessionSwitchTab'; payload: { session_id: string; tab_id: string } }
  | { type: 'WebSessionGetTabs'; payload: { session_id: string } }
  | { type: 'WebSessionGoBack'; payload: { session_id: string } }
  | { type: 'WebSessionGoForward'; payload: { session_id: string } }
  | { type: 'WebSessionReload'; payload: { session_id: string } }
  | { type: 'CommandExecute'; payload: { entry_id: string; timeout_ms: number } & VaultField }
  | { type: 'EntryGetInfo'; payload: { id: string; include_notes: boolean } & VaultField }
  | { type: 'EntryGetDocument'; payload: { id: string; vault?: unknown } }
  | { type: 'EntryUpdateNotes'; payload: { id: string; notes: string } & VaultField }
  | { type: 'DocumentCreate'; payload: { name: string; content: string; folder_id: string | null; tags: string[]; vault?: unknown } }
  | { type: 'DocumentUpdate'; payload: { id: string; content: string; name: string | null; vault?: unknown } }
  | { type: 'EntryList'; payload: { entry_type: string | null; folder_id: string | null; tags: string[] | null; limit: number | null } & VaultField }
  | { type: 'EntrySearch'; payload: { query: string; entry_type: string | null; limit: number | null } & VaultField }
  | { type: 'SshKeyGenerate'; payload: { name: string; type: 'ed25519' | 'rsa' | 'ecdsa'; bits: number | null; curve: string | null; comment: string | null; tags: string[] } & VaultField }
  | { type: 'GetTierInfo'; payload: Record<string, never> };

/** The open vault a request acts in, by id or name, when the agent named one. */
type VaultField = { vault?: unknown };

/** Entries of a list or search, and the open vaults it skipped: locked, or outside the chat's reach. */
export interface ListedEntries {
  entries: Record<string, unknown>[];
  skipped_vaults: unknown[];
}

/**
 * Sent with every request so the app can tell agents apart: each CLI agent runs its own MCP
 * process, and the app keeps one agent out of a session another agent is working in.
 */
export interface AgentIdentity {
  readonly id: string;
  readonly pid: number;
  readonly client: string | null;
}

export interface TierInfo {
  tier_name: string;
  authenticated: boolean;
}

export type IpcResponse =
  | { type: 'Success'; payload: Record<string, unknown> }
  | { type: 'Error'; payload: { code: string; message: string; reason?: unknown } };

/** Error reported by the Conduit app, carrying its machine-readable code and optional reason. */
export class IpcRequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly reason?: string,
  ) {
    super(`${code}: ${message}`);
    this.name = 'IpcRequestError';
  }
}

const TOOL_CALL_CANCELLED = 'The tool call was cancelled';

const callSignal = new AsyncLocalStorage<AbortSignal>();

/** Runs one MCP tool call: every app request it sends is dropped when `signal` fires (the agent cancelled). */
export function runWithCallSignal<T>(signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
  return callSignal.run(signal, fn);
}

/** The app's line before the response when the call waits for the user's answer. */
const WAITING_LINE = JSON.stringify({ type: 'Waiting' });

// Extra time on top of an operation's own timeout for the app to reply.
const IPC_REPLY_MARGIN_MS = 15_000;

// The app answers the link check at once; a call that waits for the user waits only after it.
const LINK_ANSWER_TIMEOUT_MS = 10_000;

const NOT_THIS_USERS_APP =
  "The agent helper only talks to this user's Conduit app, and the program at the Conduit address could not prove it is that app";

// ---------- Socket path resolution ----------

/** The configured Conduit address; on Windows only a name that leads to the app's current pipe. */
function getSocketPath(): string {
  // Allow explicit override (e.g. when Electron passes the resolved path)
  if (process.env.CONDUIT_SOCKET_PATH) {
    return process.env.CONDUIT_SOCKET_PATH;
  }

  // Derive directory name from environment (matches env-config.ts in main process)
  const dirName = process.env.CONDUIT_ENV === 'preview' ? 'conduit-dev' : 'conduit';

  // Windows: use named pipes (not filesystem sockets)
  if (os.platform() === 'win32') {
    return `\\\\.\\pipe\\${dirName}`;
  }

  const xdgRuntime = process.env.XDG_RUNTIME_DIR;
  if (xdgRuntime) {
    return path.join(xdgRuntime, dirName, 'conduit.sock');
  }

  const home = os.homedir();
  const platform = os.platform();

  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', dirName, 'conduit.sock');
  }

  if (platform === 'linux') {
    return path.join(home, '.local', 'share', dirName, 'conduit.sock');
  }

  return path.join('/tmp', dirName, 'conduit.sock');
}

// ---------- IPC Client ----------

export type KbRequestType =
  | 'KbContext' | 'KbSearch' | 'KbRead' | 'KbWrite' | 'KbLog' | 'KbVerify' | 'KbArchive' | 'KbImportNotes' | 'KbDismissMigration';

export type SecretRequestType = 'SecretCreate' | 'SecretRotate' | 'SecretCommit' | 'SecretDiscard' | 'SecretCapture';

export type MemoryRequestType = 'MemorySave' | 'MemoryForget' | 'MemoryList' | 'MemoryTidy';

export type ScheduledRequestType = 'ScheduledChatList' | 'ScheduledChatCreate' | 'ScheduledChatUpdate' | 'ScheduledChatDelete';

export class ConduitClient {
  private readonly address: string;
  private agent: AgentIdentity = { id: randomUUID(), pid: process.pid, client: null };
  // Set only when Conduit started this agent; without it the app counts the caller as an external agent.
  private readonly sessionToken = process.env.CONDUIT_AGENT_TOKEN || null;

  private constructor(address: string) {
    this.address = address;
  }

  /** Names this agent after its MCP client (from the initialize handshake) in the app's messages. */
  setClientName(name: string | null | undefined): void {
    this.agent = { ...this.agent, client: name || null };
  }

  get agentIdentity(): AgentIdentity {
    return this.agent;
  }

  static async connect(): Promise<ConduitClient> {
    const address = getSocketPath();
    readAgentLink(address);
    return new ConduitClient(address);
  }

  private sendRequest(request: IpcRequest): Promise<Record<string, unknown>> {
    return this.sendRequestWithTimeout(request, REQUEST_TIMEOUT_MS);
  }

  /** A null timeout waits as long as the app takes, for answers only the user can give. */
  private sendRequestWithTimeout(request: IpcRequest, requestedTimeoutMs: number | null): Promise<Record<string, unknown>> {
    const timeoutMs = mayAskBeforeTyping(request) ? null : requestedTimeoutMs;
    const cancelled = callSignal.getStore();
    if (cancelled?.aborted) return Promise.reject(new Error(TOOL_CALL_CANCELLED));
    return new Promise((resolve, reject) => {
      // Read on every call: the app writes a new link each time it starts.
      const link = readAgentLink(this.address);
      const challenge = newChallenge();
      let linked = false;
      const socket = net.createConnection(link.address);
      // Closing the call's connection is how the app learns the agent stopped waiting: it takes any
      // question this call raised out of the dialog and runs nothing.
      const onCancel = () => {
        socket.destroy();
        reject(new Error(TOOL_CALL_CANCELLED));
      };
      cancelled?.addEventListener('abort', onCancel, { once: true });
      socket.on('close', () => cancelled?.removeEventListener('abort', onCancel));
      // Decode as a stream so multi-byte characters split across chunks stay intact.
      socket.setEncoding('utf8');
      const reader = new LineReader();

      // Nothing but the challenge goes out until the app proves it holds this user's link key.
      socket.on('connect', () => socket.write(helloLine(challenge)));

      const sendLinkedRequest = (appChallenge: string) => {
        const token = this.sessionToken ? { token: this.sessionToken } : {};
        const proof = { link: helperProof(link.key, appChallenge) };
        socket.write(JSON.stringify({ ...request, agent: this.agent, ...token, ...proof }) + '\n');
        socket.setTimeout(timeoutMs ?? 0);
      };

      socket.on('data', (chunk) => {
        for (const line of reader.push(chunk.toString())) {
          if (!linked) {
            const appChallenge = readAnswer(link.key, challenge, line);
            if (appChallenge === null) {
              socket.destroy();
              reject(new Error(NOT_THIS_USERS_APP));
              return;
            }
            linked = true;
            sendLinkedRequest(appChallenge);
            continue;
          }
          if (line === WAITING_LINE) {
            // The user is being asked; nothing is ever decided by time passing.
            socket.setTimeout(0);
            continue;
          }
          socket.end();
          try {
            const response: IpcResponse = JSON.parse(line);
            if (response.type === 'Success') {
              resolve(response.payload);
            } else {
              const { code, message, reason } = response.payload;
              reject(new IpcRequestError(code, message, typeof reason === 'string' ? reason : undefined));
            }
          } catch (e) {
            reject(new Error(`Failed to parse IPC response: ${e}`));
          }
          return;
        }
      });

      socket.on('error', (err) => {
        reject(new Error(`IPC connection error: ${err.message}`));
      });

      socket.setTimeout(LINK_ANSWER_TIMEOUT_MS);
      socket.on('timeout', () => {
        socket.destroy();
        reject(new Error(linked ? 'IPC request timed out' : 'The Conduit app did not answer the agent link check'));
      });
    });
  }

  // ---------- Terminal operations ----------

  async terminalWrite(sessionId: string, data: Buffer | number[], vault?: unknown): Promise<void> {
    const dataArray = Array.isArray(data) ? data : Array.from(data);
    await this.sendRequest({
      type: 'TerminalWrite',
      payload: { session_id: sessionId, data: dataArray, ...vaultArg({ vault }) },
    });
  }

  async terminalReadBuffer(sessionId: string, lines: number): Promise<string> {
    const response = await this.sendRequest({
      type: 'TerminalReadBuffer',
      payload: { session_id: sessionId, lines },
    });
    return (response.content as string) ?? '';
  }

  async terminalExecute(
    sessionId: string,
    command: string,
    timeoutMs: number,
    shell: string,
    vault?: unknown,
  ): Promise<Record<string, unknown>> {
    return this.sendRequestWithTimeout(
      {
        type: 'TerminalExecute',
        payload: { session_id: sessionId, command, timeout_ms: timeoutMs, shell, ...vaultArg({ vault }) },
      },
      timeoutMs + IPC_REPLY_MARGIN_MS,
    );
  }

  async terminalSendKeys(
    sessionId: string,
    data: Buffer,
    waitMs: number,
    idleMs?: number,
    vault?: unknown,
  ): Promise<Record<string, unknown>> {
    return this.sendRequestWithTimeout(
      {
        type: 'TerminalSendKeys',
        payload: { session_id: sessionId, data: Array.from(data), wait_ms: waitMs, idle_ms: idleMs, ...vaultArg({ vault }) },
      },
      waitMs + IPC_REPLY_MARGIN_MS,
    );
  }

  async terminalReadScreen(sessionId: string, lines: number): Promise<Record<string, unknown>> {
    return this.sendRequest({
      type: 'TerminalReadScreen',
      payload: { session_id: sessionId, lines },
    });
  }

  async localShellCreate(shellType: string | null, workingDirectory: string | null = null): Promise<string> {
    const response = await this.sendRequest({
      type: 'LocalShellCreate',
      payload: { shell_type: shellType, working_directory: workingDirectory },
    });
    return response.session_id as string;
  }

  // ---------- Credential operations ----------

  /** Older apps answer with the bare array; newer ones add the open vaults they skipped. */
  async credentialList(vault?: unknown): Promise<{ credentials: Record<string, unknown>[]; skipped_vaults: unknown[] }> {
    const response = await this.sendRequest({
      type: 'CredentialList',
      payload: vaultArg({ vault }),
    });
    if (Array.isArray(response)) return { credentials: response as Record<string, unknown>[], skipped_vaults: [] };
    return {
      credentials: (response.credentials as Record<string, unknown>[]) ?? [],
      skipped_vaults: (response.skipped_vaults as unknown[]) ?? [],
    };
  }

  async kbRequest(type: KbRequestType, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.sendRequest({ type, payload } as IpcRequest);
  }

  /** Memory save, forget, list and tidy; the payload is passed through as the tool gave it. */
  async memoryRequest(type: MemoryRequestType, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.sendRequest({ type, payload } as IpcRequest);
  }

  /** Secret create/rotate/commit/discard/capture; the payload is passed through as the tool gave it. */
  async secretRequest(type: SecretRequestType, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.sendRequest({ type, payload } as IpcRequest);
  }

  /** Scheduled chat list, create, change and delete; the payload is passed through as the tool gave it. */
  async scheduledRequest(type: ScheduledRequestType, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.sendRequest({ type, payload } as IpcRequest);
  }

  /** With reveal, the app asks the user and answers only once they do, however long that takes. */
  async credentialGet(id: string, reveal?: { purpose: string }, vault?: unknown): Promise<Record<string, unknown>> {
    if (!reveal) return this.sendRequest({ type: 'CredentialGet', payload: { id, ...vaultArg({ vault }) } });
    return this.sendRequestWithTimeout({ type: 'CredentialGet', payload: { id, reveal: true, purpose: reveal.purpose, ...vaultArg({ vault }) } }, null);
  }

  async credentialCreate(
    name: string,
    username: string | null,
    password: string | null,
    domain: string | null,
    privateKey: string | null,
    tags: string[],
    credentialType: string | null = null,
    publicKey: string | null = null,
    fingerprint: string | null = null,
    totpSecret: string | null = null,
    totpIssuer: string | null = null,
    totpLabel: string | null = null,
    vault?: unknown,
  ): Promise<Record<string, unknown>> {
    return this.sendRequest({
      type: 'CredentialCreate',
      payload: {
        name,
        username,
        password,
        domain,
        private_key: privateKey,
        tags,
        credential_type: credentialType,
        public_key: publicKey,
        fingerprint,
        totp_secret: totpSecret,
        totp_issuer: totpIssuer,
        totp_label: totpLabel,
        ...vaultArg({ vault }),
      },
    });
  }

  async credentialDelete(id: string, vault?: unknown): Promise<Record<string, unknown>> {
    return this.sendRequest({
      type: 'CredentialDelete',
      payload: { id, ...vaultArg({ vault }) },
    });
  }


  // ---------- Tier info ----------

  async getTierInfo(): Promise<TierInfo> {
    const response = await this.sendRequest({
      type: 'GetTierInfo',
      payload: {},
    });
    return {
      tier_name: (response.tier_name as string) ?? 'free',
      authenticated: !!response.authenticated,
    };
  }

  // ---------- Connection operations ----------

  async connectionList(vault?: unknown): Promise<{ connections: Record<string, unknown>[]; skipped_vaults: unknown[] }> {
    const response = await this.sendRequest({
      type: 'ConnectionList',
      payload: vaultArg({ vault }),
    });
    if (Array.isArray(response)) return { connections: response as Record<string, unknown>[], skipped_vaults: [] };
    return {
      connections: (response.connections as Record<string, unknown>[]) ?? [],
      skipped_vaults: (response.skipped_vaults as unknown[]) ?? [],
    };
  }

  async connectionOpen(
    connectionType: string,
    host: string,
    port: number,
    credentialId: string | null,
    username: string | null = null,
    password: string | null = null,
    sshAuthMethod: string | null = null,
    vault?: unknown,
  ): Promise<Record<string, unknown>> {
    return this.sendRequestWithTimeout(
      {
        type: 'ConnectionOpen',
        payload: { connection_type: connectionType, host, port, credential_id: credentialId, username, password, ssh_auth_method: sshAuthMethod, ...vaultArg({ vault }) },
      },
      OPEN_TIMEOUT_MS,
    );
  }

  async connectionOpenEntry(
    entryId: string,
    sshAuthMethod: string | null = null,
    vault?: unknown,
  ): Promise<Record<string, unknown>> {
    return this.sendRequestWithTimeout({ type: 'ConnectionOpenEntry', payload: { entry_id: entryId, ssh_auth_method: sshAuthMethod, ...vaultArg({ vault }) } }, OPEN_TIMEOUT_MS);
  }

  async connectionClose(id: string): Promise<void> {
    await this.sendRequest({
      type: 'ConnectionClose',
      payload: { id },
    });
  }

  // ---------- RDP operations ----------

  async rdpScreenshot(
    connectionId: string,
    format: string,
    quality: number,
    region: [number, number, number, number] | null,
    maxWidth: number | null = null,
  ): Promise<{ image: string; imageWidth: number; imageHeight: number; nativeWidth: number; nativeHeight: number }> {
    const response = await this.sendRequest({
      type: 'RdpScreenshot',
      payload: { connection_id: connectionId, format, quality, region, max_width: maxWidth },
    });
    return {
      image: response.image as string,
      imageWidth: response.image_width as number,
      imageHeight: response.image_height as number,
      nativeWidth: (response.native_width as number) ?? (response.image_width as number),
      nativeHeight: (response.native_height as number) ?? (response.image_height as number),
    };
  }

  async rdpClick(
    connectionId: string,
    x: number,
    y: number,
    button: string,
    doubleClick: boolean,
  ): Promise<void> {
    await this.sendRequest({
      type: 'RdpClick',
      payload: { connection_id: connectionId, x, y, button, double_click: doubleClick },
    });
  }

  async rdpType(connectionId: string, text: string, delayMs: number, vault?: unknown): Promise<void> {
    await this.sendRequestWithTimeout(
      { type: 'RdpType', payload: { connection_id: connectionId, text, delay_ms: delayMs, ...vaultArg({ vault }) } },
      REQUEST_TIMEOUT_MS + text.length * delayMs,
    );
  }

  async rdpSendKey(
    connectionId: string,
    key: string,
    modifiers: string[],
    action: string,
  ): Promise<void> {
    await this.sendRequest({
      type: 'RdpSendKey',
      payload: { connection_id: connectionId, key, modifiers, action },
    });
  }

  async rdpMouseMove(connectionId: string, x: number, y: number): Promise<void> {
    await this.sendRequest({
      type: 'RdpMouseMove',
      payload: { connection_id: connectionId, x, y },
    });
  }

  async rdpMouseDrag(
    connectionId: string,
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    button: string,
  ): Promise<void> {
    await this.sendRequest({
      type: 'RdpMouseDrag',
      payload: { connection_id: connectionId, from_x: fromX, from_y: fromY, to_x: toX, to_y: toY, button },
    });
  }

  async rdpGetDimensions(connectionId: string): Promise<{ width: number; height: number }> {
    const response = await this.sendRequest({
      type: 'RdpGetDimensions',
      payload: { connection_id: connectionId },
    });
    return { width: response.width as number, height: response.height as number };
  }

  async rdpMouseScroll(
    connectionId: string,
    x: number,
    y: number,
    delta: number,
    vertical: boolean,
  ): Promise<void> {
    await this.sendRequest({
      type: 'RdpMouseScroll',
      payload: { connection_id: connectionId, x, y, delta, vertical },
    });
  }

  async rdpResize(connectionId: string, width: number, height: number): Promise<{ width: number; height: number }> {
    const response = await this.sendRequest({
      type: 'RdpResize',
      payload: { connection_id: connectionId, width, height },
    });
    return { width: response.width as number, height: response.height as number };
  }

  // ---------- VNC operations ----------

  async vncScreenshot(
    connectionId: string,
    format: string,
    quality: number,
    maxWidth: number | null = null,
  ): Promise<{ image: string; imageWidth?: number; imageHeight?: number; nativeWidth: number; nativeHeight: number }> {
    const response = await this.sendRequest({
      type: 'VncScreenshot',
      payload: { connection_id: connectionId, format, quality, max_width: maxWidth },
    });
    return {
      image: response.image as string,
      imageWidth: response.image_width as number | undefined,
      imageHeight: response.image_height as number | undefined,
      nativeWidth: (response.native_width as number) ?? 0,
      nativeHeight: (response.native_height as number) ?? 0,
    };
  }

  async vncClick(
    connectionId: string,
    x: number,
    y: number,
    button: string,
    doubleClick: boolean,
  ): Promise<void> {
    await this.sendRequest({
      type: 'VncClick',
      payload: { connection_id: connectionId, x, y, button, double_click: doubleClick },
    });
  }

  async vncType(connectionId: string, text: string, vault?: unknown): Promise<void> {
    await this.sendRequest({
      type: 'VncType',
      payload: { connection_id: connectionId, text, ...vaultArg({ vault }) },
    });
  }

  async vncSendKey(
    connectionId: string,
    key: string,
    modifiers: string[],
    action: string,
  ): Promise<void> {
    await this.sendRequest({
      type: 'VncSendKey',
      payload: { connection_id: connectionId, key, modifiers, action },
    });
  }

  async vncMouseMove(connectionId: string, x: number, y: number): Promise<void> {
    await this.sendRequest({
      type: 'VncMouseMove',
      payload: { connection_id: connectionId, x, y },
    });
  }

  async vncGetDimensions(connectionId: string): Promise<{ width: number; height: number }> {
    const response = await this.sendRequest({
      type: 'VncGetDimensions',
      payload: { connection_id: connectionId },
    });
    return { width: response.width as number, height: response.height as number };
  }

  async vncMouseScroll(
    connectionId: string,
    x: number,
    y: number,
    delta: number,
    vertical: boolean,
  ): Promise<void> {
    await this.sendRequest({
      type: 'VncMouseScroll',
      payload: { connection_id: connectionId, x, y, delta, vertical },
    });
  }

  async vncMouseDrag(
    connectionId: string,
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    button: string,
  ): Promise<void> {
    await this.sendRequest({
      type: 'VncMouseDrag',
      payload: { connection_id: connectionId, from_x: fromX, from_y: fromY, to_x: toX, to_y: toY, button },
    });
  }

  // ---------- Web operations ----------

  async webScreenshot(
    connectionId: string,
    fullPage: boolean,
    format: string | null = null,
    quality: number | null = null,
    maxWidth: number | null = null,
  ): Promise<{ image: string; imageWidth: number; imageHeight: number; viewportWidth: number; viewportHeight: number }> {
    const response = await this.sendRequest({
      type: 'WebSessionScreenshot',
      payload: { session_id: connectionId, full_page: fullPage, format, quality, max_width: maxWidth },
    });
    return {
      image: (response.image as string) ?? '',
      imageWidth: (response.image_width as number) ?? 0,
      imageHeight: (response.image_height as number) ?? 0,
      viewportWidth: (response.viewport_width as number) ?? (response.image_width as number) ?? 0,
      viewportHeight: (response.viewport_height as number) ?? (response.image_height as number) ?? 0,
    };
  }

  async webReadContent(
    connectionId: string,
    selector: string | null,
    format: string,
  ): Promise<string> {
    const response = await this.sendRequest({
      type: 'WebSessionReadContent',
      payload: { session_id: connectionId, selector, format },
    });
    return (response.content as string) ?? '';
  }

  async webNavigate(
    connectionId: string,
    url: string,
    waitUntil: 'load' | 'domcontentloaded' | 'networkidle' = 'load',
  ): Promise<void> {
    await this.sendRequest({
      type: 'WebSessionNavigate',
      payload: { session_id: connectionId, url, wait_until: waitUntil },
    });
  }

  async webGetUrl(connectionId: string): Promise<string> {
    const response = await this.sendRequest({
      type: 'WebSessionGetUrl',
      payload: { session_id: connectionId },
    });
    return (response.url as string) ?? '';
  }

  async webGetTitle(connectionId: string): Promise<string> {
    const response = await this.sendRequest({
      type: 'WebSessionGetTitle',
      payload: { session_id: connectionId },
    });
    return (response.title as string) ?? '';
  }

  async webClick(
    connectionId: string,
    x: number,
    y: number,
    button: string,
    doubleClick: boolean,
  ): Promise<void> {
    await this.sendRequest({
      type: 'WebSessionClick',
      payload: { session_id: connectionId, x, y, button, double_click: doubleClick },
    });
  }

  async webType(connectionId: string, text: string, vault?: unknown): Promise<void> {
    await this.sendRequest({
      type: 'WebSessionType',
      payload: { session_id: connectionId, text, ...vaultArg({ vault }) },
    });
  }

  async webSendKey(
    connectionId: string,
    key: string,
    modifiers: string[],
    action: string,
  ): Promise<void> {
    await this.sendRequest({
      type: 'WebSessionSendKey',
      payload: { session_id: connectionId, key, modifiers, action },
    });
  }

  async webMouseMove(connectionId: string, x: number, y: number): Promise<void> {
    await this.sendRequest({
      type: 'WebSessionMouseMove',
      payload: { session_id: connectionId, x, y },
    });
  }

  async webMouseDrag(
    connectionId: string,
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    button: string,
  ): Promise<void> {
    await this.sendRequest({
      type: 'WebSessionMouseDrag',
      payload: { session_id: connectionId, from_x: fromX, from_y: fromY, to_x: toX, to_y: toY, button },
    });
  }

  async webMouseScroll(
    connectionId: string,
    x: number,
    y: number,
    deltaX: number,
    deltaY: number,
  ): Promise<void> {
    await this.sendRequest({
      type: 'WebSessionMouseScroll',
      payload: { session_id: connectionId, x, y, delta_x: deltaX, delta_y: deltaY },
    });
  }

  async webGetDimensions(connectionId: string): Promise<{ width: number; height: number }> {
    const response = await this.sendRequest({
      type: 'WebSessionGetDimensions',
      payload: { session_id: connectionId },
    });
    return { width: response.width as number, height: response.height as number };
  }

  async webClickElement(connectionId: string, selector: string): Promise<boolean> {
    const response = await this.sendRequest({
      type: 'WebSessionClickElement',
      payload: { session_id: connectionId, selector },
    });
    return response.clicked as boolean;
  }

  async webFillInput(connectionId: string, selector: string, value: string, vault?: unknown): Promise<boolean> {
    const response = await this.sendRequest({
      type: 'WebSessionFillInput',
      payload: { session_id: connectionId, selector, value, ...vaultArg({ vault }) },
    });
    return response.filled as boolean;
  }

  async webGetElements(connectionId: string): Promise<unknown> {
    const response = await this.sendRequest({
      type: 'WebSessionGetElements',
      payload: { session_id: connectionId },
    });
    return response.elements;
  }

  async webExecuteJs(connectionId: string, code: string): Promise<unknown> {
    const response = await this.sendRequest({
      type: 'WebSessionExecuteJs',
      payload: { session_id: connectionId, code },
    });
    return response.result;
  }

  // ---------- Web tab operations ----------

  async webListTabs(connectionId: string): Promise<{ tabs: unknown[]; activeTabId: string | null }> {
    const response = await this.sendRequest({
      type: 'WebSessionGetTabs',
      payload: { session_id: connectionId },
    });
    return {
      tabs: (response.tabs as unknown[]) ?? [],
      activeTabId: (response.active_tab_id as string) ?? null,
    };
  }

  async webCreateTab(connectionId: string, url?: string): Promise<{ tabId: string }> {
    const response = await this.sendRequest({
      type: 'WebSessionCreateTab',
      payload: { session_id: connectionId, url },
    });
    return { tabId: response.tab_id as string };
  }

  async webCloseTab(connectionId: string, tabId: string): Promise<{ lastTab: boolean }> {
    const response = await this.sendRequest({
      type: 'WebSessionCloseTab',
      payload: { session_id: connectionId, tab_id: tabId },
    });
    return { lastTab: (response.last_tab as boolean) ?? false };
  }

  async webSwitchTab(connectionId: string, tabId: string): Promise<void> {
    await this.sendRequest({
      type: 'WebSessionSwitchTab',
      payload: { session_id: connectionId, tab_id: tabId },
    });
  }

  async webGoBack(connectionId: string): Promise<void> {
    await this.sendRequest({
      type: 'WebSessionGoBack',
      payload: { session_id: connectionId },
    });
  }

  async webGoForward(connectionId: string): Promise<void> {
    await this.sendRequest({
      type: 'WebSessionGoForward',
      payload: { session_id: connectionId },
    });
  }

  async webReload(connectionId: string): Promise<void> {
    await this.sendRequest({
      type: 'WebSessionReload',
      payload: { session_id: connectionId },
    });
  }

  // ---------- Command operations ----------

  async commandExecute(entryId: string, timeoutMs: number, vault?: unknown): Promise<Record<string, unknown>> {
    return this.sendRequest({
      type: 'CommandExecute',
      payload: { entry_id: entryId, timeout_ms: timeoutMs, ...vaultArg({ vault }) },
    });
  }

  // ---------- Entry operations ----------

  async entryGetInfo(id: string, includeNotes?: boolean, vault?: unknown): Promise<Record<string, unknown>> {
    return this.sendRequest({
      type: 'EntryGetInfo',
      payload: { id, include_notes: includeNotes ?? false, ...vaultArg({ vault }) },
    });
  }

  async entryGetDocument(id: string, vault?: unknown): Promise<Record<string, unknown>> {
    return this.sendRequest({
      type: 'EntryGetDocument',
      payload: { id, ...vaultArg({ vault }) },
    });
  }

  async entryUpdateNotes(id: string, notes: string, vault?: unknown): Promise<Record<string, unknown>> {
    return this.sendRequest({
      type: 'EntryUpdateNotes',
      payload: { id, notes, ...vaultArg({ vault }) },
    });
  }

  async documentCreate(
    name: string,
    content: string,
    folderId: string | null,
    tags: string[],
    vault?: unknown,
  ): Promise<Record<string, unknown>> {
    return this.sendRequest({
      type: 'DocumentCreate',
      payload: { name, content, folder_id: folderId, tags, ...vaultArg({ vault }) },
    });
  }

  async documentUpdate(
    id: string,
    content: string,
    name: string | null,
    vault?: unknown,
  ): Promise<Record<string, unknown>> {
    return this.sendRequest({
      type: 'DocumentUpdate',
      payload: { id, content, name, ...vaultArg({ vault }) },
    });
  }

  async entryList(
    entryType: string | null = null,
    folderId: string | null = null,
    tags: string[] | null = null,
    limit: number | null = null,
    vault?: unknown,
  ): Promise<ListedEntries> {
    const response = await this.sendRequest({
      type: 'EntryList',
      payload: { entry_type: entryType, folder_id: folderId, tags, limit, ...vaultArg({ vault }) },
    });
    return listedEntries(response);
  }

  async entrySearch(
    query: string,
    entryType: string | null = null,
    limit: number | null = null,
    vault?: unknown,
  ): Promise<ListedEntries> {
    const response = await this.sendRequest({
      type: 'EntrySearch',
      payload: { query, entry_type: entryType, limit, ...vaultArg({ vault }) },
    });
    return listedEntries(response);
  }

  async sshKeyGenerate(
    name: string,
    type: 'ed25519' | 'rsa' | 'ecdsa',
    bits: number | null = null,
    curve: string | null = null,
    comment: string | null = null,
    tags: string[] = [],
    vault?: unknown,
  ): Promise<Record<string, unknown>> {
    return this.sendRequest({
      type: 'SshKeyGenerate',
      payload: { name, type, bits, curve, comment, tags, ...vaultArg({ vault }) },
    });
  }
}

function listedEntries(response: Record<string, unknown>): ListedEntries {
  return {
    entries: (response.entries as Record<string, unknown>[]) ?? [],
    skipped_vaults: (response.skipped_vaults as unknown[]) ?? [],
  };
}
