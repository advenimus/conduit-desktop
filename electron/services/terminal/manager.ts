/**
 * Unified terminal session manager for local shells and SSH sessions.
 *
 * Port of src-tauri/src/terminal_manager.rs
 *
 * Manages the lifecycle of all terminal sessions:
 *  - local PTY shells   (node-pty)
 *  - remote SSH shells   (ssh2)
 *
 * Every chunk of output feeds three consumers:
 *  - the raw output (legacy `readBuffer()` for older MCP clients),
 *  - the display filter → renderer + headless screen mirror,
 *  - live listeners (terminal_execute / terminal_send_keys captures).
 *
 * Data is forwarded to the renderer via
 *   mainWindow.webContents.send('terminal:data', { sessionId, data: string })
 */

import { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';

import { createLocalPty, parseShellType, type LocalPty, type ShellType } from './pty.js';
import { SshSession, type SshConfig } from '../ssh/client.js';
import { AnsiStripper } from './ansi.js';
import { CommandExecution, type ExecIo, type ExecResult } from './command-execution.js';
import { DisplayFilter } from './display-filter.js';
import { TerminalError } from './errors.js';
import { SessionEnds, type EndsSessions, type SessionEndedListener } from '../session-ends.js';
import { OutputCapture } from './output-capture.js';
import { HIDE_NOTHING } from '../secrets/hide-secrets.js';
import type { ChatProvider } from '../chats/chat-events.js';
import { agentTerminalActive, TerminalChats, type TerminalChatInfo } from './terminal-chats.js';
import { RawOutput } from './raw-output.js';
import { ScreenMirror, type ScreenSnapshot } from './screen-mirror.js';
import { serverEndedReason } from './server-ended-reason.js';
import {
  detectShellKind,
  newMarkerId,
  planCommandInput,
  resolveShellFamily,
  type ShellKind,
  type ShellPreference,
} from './shell-wrapper.js';

// ── Types ────────────────────────────────────────────────────────────

/** How a session's shell or connection ended, as the window hears it. `ended`: on purpose, so its tab can close. */
interface SessionEnd {
  error: string | null;
  ended: boolean;
}

interface SessionState {
  rawOutput: RawOutput;
  started: boolean;
  preStartDisplay: string[];
  display: DisplayFilter;
  mirror: ScreenMirror;
  listeners: Set<(text: string) => void>;
  closeListeners: Set<() => void>;
  createdAt: number;
  lastOutputAt: number;
  /** Last keystroke or paste from the user or an agent; null before the first one. */
  lastInputAt: number | null;
  outputChars: number;
  shellKind: ShellKind;
  exec: CommandExecution | null;
  closed: boolean;
  /** Set once the shell or connection is gone; kept for a window that has not started reading yet. */
  end: SessionEnd | null;
  /** Closed by id: the caller sees to the tab, which may already hold the next connection. */
  closedByCaller: boolean;
}

interface LocalShellEntry extends SessionState {
  kind: 'local';
  pty: LocalPty;
}

interface SshEntry extends SessionState {
  kind: 'ssh';
  session: SshSession;
  lastError: string | null;
  personTyped: boolean;
  /** The end of what was shown to the person, without the wrappers typed around an agent's commands. */
  shownTail: string;
}

type SessionEntry = LocalShellEntry | SshEntry;

export interface ExecuteRequest {
  command: string;
  /** What the screen shows as the command, when it holds a secret; absent: the command itself. */
  shown?: string;
  timeoutMs: number;
  shell: ShellPreference;
}

export interface ExecuteResponse extends ExecResult {
  /** Visible screen when the shell never started the command, to show what it is doing instead. */
  screen?: string[];
}

export interface SendKeysResult {
  bytes_sent: number;
  output?: string;
  truncated?: boolean;
  screen?: string[];
}

const CLOSED_WHILE_CONNECTING = 'The session was closed while it was connecting.';

/** Why a terminal chat asked for before the account ended does not start. */
export const AGENT_TERMINALS_CLOSED = 'The account changed while the terminal chat was starting, so it did not start.';

// A new session gets time to print its prompt before a command is typed.
const READY_YOUNG_SESSION_MS = 15_000;
const READY_QUIET_MS = 300;
const READY_MAX_WAIT_MS = 5_000;
const POLL_MS = 50;
const DEFAULT_IDLE_MS = 400;
const SEND_KEYS_OUTPUT_CHARS = 16_000;
const SCREEN_TAIL_LINES = 15;
/** Room for the server's last lines, the blank ones and escape sequences among them. */
const SHOWN_TAIL_CHARS = 4_096;
const CTRL_C = 0x03;
const COMMAND_GOING_OUT =
  'Nothing was sent. A command was sent to this session and has not started yet. Send the keys again when its ' +
  'terminal_execute call has returned. Until then only Ctrl+C goes through: "\\x03" with nothing else.';

// xterm sends these when the terminal gains or loses focus (if the app asked for focus events).
const FOCUS_REPORTS: ReadonlySet<string> = new Set(['\x1b[I', '\x1b[O']);
// What else xterm sends on its own, answering the program: device, status, position, mode, size, colour and setting reports.
const QUERY_REPLY = /^(?:\x1b\[[?>]?[\d;]*(?:c|n|R|t|\$y)|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\)+$/;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * A shell that exits is taken as ended on purpose only when the person typed something. One that exits before that (a
 * nologin account, a login script turning people away) stays up, saying what the server said, whatever its code.
 */
function sshEnd(entry: SshEntry, exitCode: number | null): SessionEnd {
  if (entry.lastError !== null || exitCode === null) return { error: entry.lastError, ended: false };
  if (entry.personTyped) return { error: null, ended: true };
  return { error: serverEndedReason(exitCode, entry.shownTail), ended: false };
}

// ── TerminalManager ──────────────────────────────────────────────────

export class TerminalManager implements EndsSessions {
  private sessions = new Map<string, SessionEntry>();
  /** SSH sessions still connecting. dispose() empties it, and one that is no longer here closes as soon as it connects. */
  private readonly connecting = new Set<SshSession>();
  private readonly ends = new SessionEnds();
  private agentSessionIds = new Set<string>();
  private agentEpoch = 0;
  private readonly terminalChatList = new TerminalChats();
  private getMainWindow: () => BrowserWindow | null;

  /**
   * @param getMainWindow  Getter that returns the current BrowserWindow
   *                       (or null if none exists yet).
   */
  /**
   * @param answersQueries  True while the main process, not the window, answers the program's
   *                        questions to the terminal: while an agent drives the session, the
   *                        window's input (its replies included) is refused.
   */
  constructor(
    getMainWindow: () => BrowserWindow | null,
    private readonly answersQueries: (sessionId: string) => boolean = () => false,
  ) {
    this.getMainWindow = getMainWindow;
  }

  /** Hears a terminal chat start, close, or start or stop working. Returns a function that stops listening. */
  onTerminalChatsChanged(listener: () => void): () => void {
    return this.terminalChatList.onChange(listener);
  }

  /** The terminal chats running here, oldest first. */
  terminalChats(): TerminalChatInfo[] {
    return this.terminalChatList.list();
  }

  /** Hears every session that ends: its shell or command exits, its connection drops, or it is closed. */
  onSessionEnded(listener: SessionEndedListener): void {
    this.ends.on(listener);
  }

  // ── Local shell ──────────────────────────────────────────────────

  /**
   * Create a local PTY shell. Returns the session ID.
   *
   * The PTY is spawned immediately but data is NOT forwarded to the
   * renderer until `startReading()` is called.  This mirrors the Rust
   * implementation's two-phase approach so the frontend can set up its
   * event listener before any data arrives.
   */
  createLocalShell(shellType?: string | null, cwd?: string | null): string {
    const id = randomUUID();
    const st: ShellType = parseShellType(shellType);
    const pty = createLocalPty({ shellType: st, cwd: cwd ?? undefined });
    const entry = this.attachLocal(id, pty, detectShellKind(pty.file));

    // Auto-print working directory so the user sees where they are.
    // Injected as synthetic output (not a PTY command) to avoid echo issues.
    if (cwd) this.ingest(entry, `${cwd}\r\n`, true);

    return id;
  }

  /**
   * Create a terminal running a specific command (e.g. `claude` or `codex` CLI).
   * Same lifecycle as createLocalShell but spawns a command instead of a shell.
   */
  createAgentTerminal(opts: {
    command: string;
    args?: string[];
    cwd?: string;
    /** The program's whole environment: an agent's is built by hand, never copied from the app's. */
    env?: Readonly<Record<string, string>>;
    /** Runs once, when the program exits or the terminal closes, whichever comes first. */
    onExit?: () => void;
    /** The provider of the terminal chat this terminal is; a paired phone lists it. */
    chatProvider?: ChatProvider;
    /**
     * `agentTerminalsEpoch` read before the terminal was asked for: when agent terminals were all
     * closed since (the account ended), nothing starts and this throws.
     */
    startedIn?: number;
  }): string {
    if (opts.startedIn !== undefined && opts.startedIn !== this.agentEpoch) throw new Error(AGENT_TERMINALS_CLOSED);
    const id = randomUUID();
    const pty = createLocalPty({ command: opts.command, args: opts.args, cwd: opts.cwd, env: opts.env, inheritEnv: false });
    const entry = this.attachLocal(id, pty, 'unknown');
    if (opts.onExit) {
      const onExit = opts.onExit;
      let ran = false;
      // A program that ignores the hangup keeps running after close, but its token ends with the terminal.
      const once = () => {
        if (ran) return;
        ran = true;
        onExit();
      };
      pty.pty.onExit(once);
      entry.closeListeners.add(once);
    }
    this.agentSessionIds.add(id);
    if (opts.chatProvider) this.terminalChatList.add(id, opts.chatProvider, entry);
    return id;
  }

  private attachLocal(id: string, pty: LocalPty, shellKind: ShellKind): LocalShellEntry {
    const entry: LocalShellEntry = {
      kind: 'local',
      pty,
      ...this.newState(shellKind),
      display: new DisplayFilter((text) => this.show(id, entry, text)),
    };
    pty.pty.onData((data: string) => {
      this.ingest(entry, data);
      this.terminalChatList.printed(id);
    });
    pty.pty.onExit(({ exitCode }) => {
      const error = exitCode !== 0 ? `Process exited with code ${exitCode}` : null;
      this.ended(id, entry, { error, ended: false });
    });
    this.answerQueries(id, entry);
    this.sessions.set(id, entry);
    return entry;
  }

  // ── SSH session ──────────────────────────────────────────────────

  /** Create and connect an SSH session. Returns the session ID. */
  async createSshSession(config: SshConfig): Promise<string> {
    const id = randomUUID();
    const session = new SshSession(config);
    const decoder = new StringDecoder('utf8');

    const entry: SshEntry = {
      kind: 'ssh',
      session,
      lastError: null,
      personTyped: false,
      shownTail: '',
      ...this.newState('posix'),
      display: new DisplayFilter((text) => {
        entry.shownTail = (entry.shownTail + text).slice(-SHOWN_TAIL_CHARS);
        this.show(id, entry, text);
      }),
    };

    // Log SSH errors and capture for disconnect reporting
    session.on('error', (err: Error) => {
      console.error(`[terminal] SSH session ${id} error:`, err.message);
      entry.lastError = err.message;
    });

    // Attached BEFORE connect() so MOTD/banner data is never lost. The decoder
    // keeps multi-byte characters intact across chunk boundaries.
    session.on('data', (data: Buffer) => this.ingest(entry, decoder.write(data)));
    session.on('close', (exitCode: number | null) => this.ended(id, entry, sshEnd(entry, exitCode)));
    this.answerQueries(id, entry);

    this.connecting.add(session);
    try {
      await session.connect();
      if (!this.connecting.has(session)) {
        session.close();
        throw new Error(CLOSED_WHILE_CONNECTING);
      }
    } catch (err) {
      this.disposeState(entry);
      throw err;
    } finally {
      this.connecting.delete(session);
    }

    this.sessions.set(id, entry);
    return id;
  }

  // ── Start reading (two-phase start) ──────────────────────────────

  /**
   * Begin forwarding data from the underlying PTY/SSH channel to the
   * renderer.  Must be called by the frontend after it has set up its
   * `terminal:data` event listener.
   */
  startReading(sessionId: string): void {
    const entry = this.sessions.get(sessionId);
    if (!entry) throw new Error(`Session ${sessionId} not found`);
    if (entry.started) return; // idempotent
    entry.started = true;

    // Replay display output produced before the renderer was listening
    for (const chunk of entry.preStartDisplay) {
      this.emitRaw(sessionId, chunk);
    }
    entry.preStartDisplay.length = 0;
    if (entry.end) this.announceEnd(sessionId, entry, entry.end);
  }

  // ── Write / Resize / ReadBuffer / Close ──────────────────────────

  /** The person's input, from the window or typed for them; an agent's goes through sendKeys. */
  write(sessionId: string, data: Uint8Array): void {
    const entry = this.sessions.get(sessionId);
    const text = Buffer.from(data).toString('utf-8');
    if (entry?.kind === 'ssh' && !FOCUS_REPORTS.has(text) && !QUERY_REPLY.test(text)) entry.personTyped = true;
    this.send(sessionId, data);
  }

  private send(sessionId: string, data: Uint8Array): void {
    const entry = this.sessions.get(sessionId);
    if (!entry) throw new Error(`Session ${sessionId} not found`);

    // Ctrl+C from anyone (user or agent) may end a running terminal_execute command.
    if (data.includes(CTRL_C)) entry.exec?.interrupt();

    const text = Buffer.from(data).toString('utf-8');
    if (!FOCUS_REPORTS.has(text)) {
      entry.lastInputAt = Date.now();
      this.terminalChatList.touched(sessionId);
    }
    if (entry.kind === 'local') {
      entry.pty.pty.write(text);
    } else {
      entry.session.write(data);
    }
  }

  resize(sessionId: string, cols: number, rows: number): void {
    const entry = this.sessions.get(sessionId);
    if (!entry) throw new Error(`Session ${sessionId} not found`);

    if (entry.kind === 'local') {
      entry.pty.pty.resize(cols, rows);
    } else {
      entry.session.resize(cols, rows);
    }
    entry.mirror.resize(cols, rows);
  }

  /** Tail of the raw output (unfiltered, with escape sequences). Kept for older MCP clients. */
  readBuffer(sessionId: string, lines: number): string {
    const entry = this.sessions.get(sessionId);
    if (!entry) throw new Error(`Session ${sessionId} not found`);

    return entry.rawOutput.read(lines);
  }

  /** Whether a full-screen program (a pager, an editor) has the terminal's screen now. */
  isFullScreen(sessionId: string): boolean {
    return this.sessions.get(sessionId)?.mirror.alternateScreen ?? false;
  }

  /** Whether an agent's command was asked for and the shell has not begun it: it waits for the shell or is being typed. */
  isCommandGoingOut(sessionId: string): boolean {
    return this.sessions.get(sessionId)?.exec?.goingOut ?? false;
  }

  /** Plain-text view of what the user's terminal currently shows. */
  readScreen(sessionId: string, lines: number): Promise<ScreenSnapshot> {
    return this.requireSession(sessionId).mirror.snapshot(lines);
  }

  /** Closes one session for a caller that takes its tab down or reuses it, so the window is told nothing more of it. */
  close(sessionId: string): void {
    const entry = this.sessions.get(sessionId);
    if (!entry) return; // already gone
    entry.closedByCaller = true;
    this.shut(sessionId, entry);
  }

  private shut(sessionId: string, entry: SessionEntry): void {
    if (entry.kind === 'local') {
      entry.pty.kill();
    } else {
      entry.session.close();
    }
    this.removeSession(sessionId, entry);
  }

  // ── Agent command execution ──────────────────────────────────────

  /**
   * Run a command in the session's shell and wait for it to finish.
   * One command at a time per session; a timed-out command keeps the session
   * busy until it prints its end marker or is interrupted with Ctrl+C.
   */
  async execute(sessionId: string, request: ExecuteRequest, hide = HIDE_NOTHING): Promise<ExecuteResponse> {
    const entry = this.requireSession(sessionId);
    if (entry.exec?.active) throw this.busyError(entry.exec);
    const family = resolveShellFamily(request.shell, entry.shellKind);

    const id = newMarkerId();
    const execution: CommandExecution = new CommandExecution(this.execIo(entry), id, request.command, () => {
      if (entry.exec === execution) entry.exec = null;
      entry.display.endExec(id);
    });
    entry.exec = execution;

    try {
      const deadline = Date.now() + request.timeoutMs;
      await entry.mirror.flush();
      if (entry.mirror.alternateScreen) {
        throw new TerminalError(
          'SCREEN_BUSY',
          'A full-screen program (editor, pager, top, …) is open in this session. ' +
            'Read it with terminal_read_pane and exit it with terminal_send_keys before running commands.',
        );
      }
      await this.waitForShellReady(entry, deadline);

      const input = planCommandInput(family, request.command, id, entry.mirror.bracketedPasteMode);
      entry.display.beginExec(id, request.shown ?? request.command);
      const result = await execution.run(input, Math.max(1_000, deadline - Date.now()), hide);

      if (result.started || result.status === 'session_closed') return result;
      entry.display.endExec(id);
      const screen = await entry.mirror.snapshot(SCREEN_TAIL_LINES);
      return { ...result, screen: screen.lines };
    } catch (err) {
      if (entry.exec === execution) entry.exec = null;
      entry.display.endExec(id);
      throw err;
    }
  }

  /**
   * Send an agent's keys. With `waitMs > 0`, also wait for the output to settle and
   * return what the session printed in response. Refused while a command goes out: the
   * keys would join its line, which was checked without them. The user's typing takes `write`.
   */
  async sendKeys(
    sessionId: string,
    data: Uint8Array,
    opts: { waitMs: number; idleMs?: number },
    hide = HIDE_NOTHING,
  ): Promise<SendKeysResult> {
    const entry = this.requireSession(sessionId);
    if (entry.exec?.goingOut && data.some((byte) => byte !== CTRL_C)) throw new TerminalError('SESSION_BUSY', COMMAND_GOING_OUT);
    if (opts.waitMs <= 0) {
      this.send(sessionId, data);
      return { bytes_sent: data.length };
    }

    const idleMs = opts.idleMs ?? DEFAULT_IDLE_MS;
    const stripper = new AnsiStripper();
    const capture = new OutputCapture(0, SEND_KEYS_OUTPUT_CHARS);
    let lastOutputAt = 0;
    let closed = false;
    const unsubscribe = this.execIo(entry).subscribe((text) => {
      const plain = stripper.push(text);
      if (!plain) return;
      capture.append(plain);
      lastOutputAt = Date.now();
    });
    const onClose = () => { closed = true; };
    entry.closeListeners.add(onClose);

    try {
      this.send(sessionId, data);
      const deadline = Date.now() + opts.waitMs;
      while (!closed && Date.now() < deadline) {
        if (lastOutputAt > 0 && Date.now() - lastOutputAt >= idleMs) break;
        await delay(POLL_MS);
      }
    } finally {
      unsubscribe();
      entry.closeListeners.delete(onClose);
    }

    const captured = capture.render(hide);
    const result: SendKeysResult = {
      bytes_sent: data.length,
      output: captured.text.replace(/^\n/, '').trimEnd(),
      truncated: captured.truncated,
    };
    if (!closed) {
      const screen = await entry.mirror.snapshot(SCREEN_TAIL_LINES);
      if (screen.alternateScreen) result.screen = screen.lines;
    }
    return result;
  }

  // ── Query helpers ────────────────────────────────────────────────

  isConnected(sessionId: string): boolean {
    const entry = this.sessions.get(sessionId);
    if (!entry) return false;

    if (entry.kind === 'local') {
      // node-pty doesn't expose a direct "alive" check; the session
      // is removed on exit via onExit handler, so presence = connected.
      return true;
    }
    return entry.session.connected;
  }

  listSessions(): string[] {
    return Array.from(this.sessions.keys());
  }

  /**
   * Ends every CLI agent terminal (terminal chats among them): their programs and what they printed.
   * One asked for before this and not yet started never starts (createAgentTerminal's `startedIn`).
   */
  closeAgentTerminals(): void {
    this.agentEpoch += 1;
    for (const [id, entry] of [...this.sessions]) {
      if (this.agentSessionIds.has(id)) this.shut(id, entry);
    }
  }

  /** Changes each time every agent terminal is closed; see createAgentTerminal's `startedIn`. */
  get agentTerminalsEpoch(): number {
    return this.agentEpoch;
  }

  isAgentTerminal(sessionId: string): boolean {
    return this.agentSessionIds.has(sessionId);
  }

  /**
   * Open connections (SSH, local shells) and CLI agent terminals running an AI task
   * (agentTerminalActive); an idle agent terminal counts as neither.
   */
  countSessions(nowMs: number = Date.now()): { connections: number; agents: number } {
    let connections = 0;
    let agents = 0;
    for (const [id, entry] of this.sessions) {
      if (!this.agentSessionIds.has(id)) connections += 1;
      else if (agentTerminalActive(entry, nowMs)) agents += 1;
    }
    return { connections, agents };
  }

  // ── Internal helpers ─────────────────────────────────────────────

  private newState(shellKind: ShellKind): Omit<SessionState, 'display'> {
    const now = Date.now();
    return {
      rawOutput: new RawOutput(),
      started: false,
      preStartDisplay: [],
      mirror: new ScreenMirror(),
      listeners: new Set(),
      closeListeners: new Set(),
      createdAt: now,
      lastOutputAt: now,
      lastInputAt: null,
      outputChars: 0,
      shellKind,
      exec: null,
      closed: false,
      end: null,
      closedByCaller: false,
    };
  }

  private answerQueries(sessionId: string, entry: SessionEntry): void {
    entry.mirror.onReply((reply) => {
      if (entry.closed || !this.answersQueries(sessionId)) return;
      if (entry.kind === 'local') entry.pty.pty.write(reply);
      else entry.session.write(Buffer.from(reply, 'utf-8'));
    });
  }

  private requireSession(sessionId: string): SessionEntry {
    const entry = this.sessions.get(sessionId);
    if (!entry) {
      throw new TerminalError(
        'SESSION_NOT_FOUND',
        `Session ${sessionId} not found. It may have been closed; call connection_list for current session ids.`,
      );
    }
    return entry;
  }

  private execIo(entry: SessionEntry): ExecIo {
    return {
      write: (text) => {
        if (entry.kind === 'local') entry.pty.pty.write(text);
        else entry.session.write(Buffer.from(text, 'utf-8'));
      },
      subscribe: (listener) => {
        entry.listeners.add(listener);
        return () => entry.listeners.delete(listener);
      },
      onClose: (listener) => {
        entry.closeListeners.add(listener);
        return () => entry.closeListeners.delete(listener);
      },
    };
  }

  private busyError(exec: CommandExecution): TerminalError {
    const seconds = Math.round((Date.now() - exec.startedAt) / 1000);
    if (exec.detached) {
      return new TerminalError(
        'SESSION_BUSY',
        `The previous command timed out and is still running (started ${seconds}s ago). ` +
          'Check it with terminal_read_pane, answer any prompt with terminal_send_keys, ' +
          'or interrupt it by sending "\\x03" with terminal_send_keys.',
      );
    }
    return new TerminalError(
      'SESSION_BUSY',
      'Another terminal_execute call is still running in this session ' +
        `(started ${seconds}s ago). Wait for it to return before running the next command.`,
    );
  }

  private async waitForShellReady(entry: SessionEntry, deadline: number): Promise<void> {
    const limit = Math.min(deadline, Date.now() + READY_MAX_WAIT_MS);
    while (Date.now() < limit) {
      const young = Date.now() - entry.createdAt < READY_YOUNG_SESSION_MS;
      const quiet = Date.now() - entry.lastOutputAt >= READY_QUIET_MS;
      if (entry.outputChars > 0 && (!young || quiet)) return;
      await delay(POLL_MS);
    }
  }

  private ingest(entry: SessionEntry, text: string, synthetic = false): void {
    if (!text || entry.closed) return;
    entry.rawOutput.append(text);
    if (!synthetic) {
      entry.lastOutputAt = Date.now();
      entry.outputChars += text.length;
    }
    // Display first, so the filter has consumed an end marker before an
    // execution that saw it finishes and resets the filter.
    entry.display.push(text);
    for (const listener of entry.listeners) listener(text);
  }

  private show(sessionId: string, entry: SessionEntry, text: string): void {
    entry.mirror.write(text);
    if (entry.started) this.emitRaw(sessionId, text);
    else entry.preStartDisplay.push(text);
  }

  private notifyClosed(entry: SessionEntry): void {
    for (const listener of [...entry.closeListeners]) listener();
  }

  /** The shell or connection is gone, whether or not the window started reading it. */
  private ended(sessionId: string, entry: SessionEntry, end: SessionEnd): void {
    this.notifyClosed(entry);
    if (this.sessions.get(sessionId) === entry) this.ends.report(sessionId, entry);
    entry.end = end;
    if (entry.started) this.announceEnd(sessionId, entry, end);
  }

  private announceEnd(sessionId: string, entry: SessionEntry, end: SessionEnd): void {
    this.removeSession(sessionId, entry);
    if (!entry.closedByCaller) this.sendStatus(sessionId, end);
  }

  private removeSession(sessionId: string, entry: SessionEntry): void {
    if (this.sessions.get(sessionId) === entry) {
      this.ends.report(sessionId, entry);
      this.sessions.delete(sessionId);
      this.agentSessionIds.delete(sessionId);
      this.terminalChatList.remove(sessionId);
    }
    this.disposeState(entry);
  }

  private disposeState(entry: SessionEntry): void {
    entry.closed = true;
    this.notifyClosed(entry);
    entry.exec?.dispose();
    entry.display.dispose();
    entry.mirror.dispose();
  }

  private sendStatus(sessionId: string, end: SessionEnd): void {
    const win = this.getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send('terminal:status', {
        sessionId,
        status: 'disconnected',
        ...end,
      });
    }
  }

  /** Send display text to the renderer. */
  private emitRaw(sessionId: string, text: string): void {
    const win = this.getMainWindow();
    if (!win || win.isDestroyed()) return;
    win.webContents.send('terminal:data', { sessionId, data: text });
  }

  /** Closes every session, also one that is still connecting (the last vault locked, or the app quits). */
  dispose(): void {
    this.connecting.clear();
    for (const [id, entry] of this.sessions) {
      this.shut(id, entry);
    }
  }
}
