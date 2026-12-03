// One Claude chat: the user's own Claude Code, started once through the Agent SDK and kept for the
// whole chat, with Conduit's MCP server as its only tools. Its messages become provider-neutral
// ChatEvents; every tool call asks the user through the chat's tool approval.

import type { McpStdioServerConfig, Options, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { AGENT_TOKEN_ENV, type AgentLaunchToken } from '../agent-session-tokens.js';
import type { ChatRef } from '../request-caller.js';
import { CONDUIT_SERVER, type ChatToolApproval } from './chat-tool-approval.js';
import { chatName } from './chat-name.js';
import type { ChatStart } from '../ai/providers/provider-help.js';
import { ClaudeStartupSignIn } from '../ai/providers/claude-startup-sign-in.js';
import { signInLabel, type SignIn } from '../ai/providers/sign-in.js';
import type { ChatEvent } from './chat-events.js';
import { ClaudeStream } from './claude-stream.js';
import { InputQueue } from './input-queue.js';
import type { ProviderChat } from './chat-host.js';

export interface ClaudeChatDeps {
  query: (args: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => Query;
  /** The user's Claude Code and the environment built for it (the install check), with a note to show once. */
  findInstall(): Promise<{ path: string | null; env: Record<string, string>; chatStart: ChatStart; note?: string }>;
  /** Conduit's MCP server for this chat, given the chat's session token; null when Conduit's tools are off. */
  conduitServer(tokenEnv: Readonly<Record<string, string>>): McpStdioServerConfig | null;
  tokens: { forNewAgent(): AgentLaunchToken };
  /** The chat's own empty working folder. */
  workDir: string;
  instructions: string;
  chatId: string;
  /** The tool approval of the chat's Claude process, keyed by its session token. */
  toolApproval(token: string, chat: () => ChatRef): ChatToolApproval;
}

const NO_TOOLS = "Conduit's tools are not available right now, so the chat cannot start.";
const STOPPED = 'Claude stopped. Start a new chat to go on.';
const ENDED = 'This chat has ended. Start a new chat to go on.';

interface Running {
  input: InputQueue<SDKUserMessage>;
  query: Query;
  launch: AgentLaunchToken;
  approval: ChatToolApproval;
}

export class ClaudeChat implements ProviderChat {
  private process: Running | null = null;
  private turnRunning = false;
  private ended = false;
  private closing = false;
  private firstMessage: string | null = null;

  constructor(
    private readonly deps: ClaudeChatDeps,
    private readonly emit: (event: ChatEvent) => void,
  ) {}

  /** A turn is in flight. */
  get running(): boolean {
    return this.turnRunning;
  }

  async send(text: string): Promise<void> {
    if (this.ended) throw new Error(ENDED);
    if (this.turnRunning) throw new Error('Wait for the reply before sending another message.');
    const running = this.process ?? (await this.start());
    this.turnRunning = true;
    this.firstMessage ??= text;
    running.input.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null } as SDKUserMessage);
    this.emit({ type: 'user_message', text });
  }

  async interrupt(): Promise<void> {
    if (this.process && this.turnRunning) await this.process.query.interrupt();
  }

  close(): void {
    if (this.closing) return;
    this.closing = true;
    const running = this.process;
    if (!running) {
      this.finish(undefined);
      return;
    }
    running.approval.end();
    running.input.close();
    running.query.close();
  }

  private chat(): ChatRef {
    return { id: this.deps.chatId, name: chatName('claude', this.firstMessage) };
  }

  private async start(): Promise<Running> {
    const install = await this.deps.findInstall();
    if (!install.chatStart.allowed) throw new Error(install.chatStart.message);
    if (install.note) this.emit({ type: 'notice', text: install.note });
    const launch = this.deps.tokens.forNewAgent();
    let approval: ChatToolApproval | null = null;
    try {
      const server = this.deps.conduitServer(launch.env);
      if (!server) throw new Error(NO_TOOLS);
      approval = this.deps.toolApproval(launch.env[AGENT_TOKEN_ENV], () => this.chat());
      const input = new InputQueue<SDKUserMessage>();
      const query = this.deps.query({ prompt: input, options: this.options(install, server, approval) });
      const running = { input, query, launch, approval };
      this.process = running;
      void this.consume(running);
      return running;
    } catch (err) {
      approval?.end();
      launch.release();
      throw err;
    }
  }

  private options(install: { path: string | null; env: Record<string, string> }, server: McpStdioServerConfig, approval: ChatToolApproval): Options {
    return {
      pathToClaudeCodeExecutable: install.path!,
      env: install.env,
      cwd: this.deps.workDir,
      settingSources: [],
      tools: [],
      strictMcpConfig: true,
      settings: { disableClaudeAiConnectors: true },
      mcpServers: { [CONDUIT_SERVER]: { ...server, alwaysLoad: true } },
      permissionMode: 'default',
      canUseTool: approval.canUseTool,
      includePartialMessages: true,
      systemPrompt: this.deps.instructions,
    };
  }

  private async consume(running: Running): Promise<void> {
    const stream = new ClaudeStream();
    const signIn = new ClaudeStartupSignIn();
    const showSignIn = (changed: SignIn | null) => {
      if (changed) this.emit({ type: 'sign_in', label: signInLabel('claude', changed) });
    };
    running.query.accountInfo().then((info) => showSignIn(signIn.account(info)), () => {});
    let lastTurnFailed = false;
    try {
      for await (const msg of running.query as AsyncIterable<SDKMessage>) {
        showSignIn(signIn.observe(msg as unknown as { type: string }));
        for (const event of stream.events(msg)) {
          if (event.type === 'tool_result') running.approval.toolResult(event.id);
          if (event.type === 'turn_ended') {
            running.approval.turnEnded();
            this.turnRunning = false;
            lastTurnFailed = event.outcome === 'error';
          }
          this.emit(event);
        }
      }
      this.finish(this.closing ? undefined : STOPPED);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.finish(this.closing ? undefined : lastTurnFailed ? STOPPED : `Claude stopped: ${reason}`);
    } finally {
      running.approval.end();
      running.input.close();
      running.launch.release();
    }
  }

  private finish(message: string | undefined): void {
    if (this.ended) return;
    this.ended = true;
    this.turnRunning = false;
    this.emit(message ? { type: 'ended', message } : { type: 'ended' });
  }
}
