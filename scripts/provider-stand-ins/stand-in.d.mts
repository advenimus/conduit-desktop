// Types for stand-in.mjs, so TypeScript tests can import it.

export interface StandInState {
  tapes: string[];
  position: { segment?: number; tape?: number };
  /** The first way the host left the recording (a loud failure), or null. */
  diverged: string | null;
  /** What the stand-in saw: launches with their arguments, prompts, questions and answers. */
  log: Array<Record<string, unknown>>;
  ids?: Record<string, string>;
}

interface StandIn {
  /** The folder holding the executable, its state and its provider folders. */
  dir: string;
  /** The fake program: give it to the Agent SDK as pathToClaudeCodeExecutable, or run `<executable> app-server`. */
  executable: string;
  state(): StandInState;
  /** Lets the oldest naming reply held by `holdName` go on; a later naming run is held again. */
  releaseName(): void;
  /**
   * Removes the folder when the stand-in made it. Throws while one of its processes still runs: wait
   * until the code that started it has stopped it (a closed chat said it ended, a host was disposed).
   */
  close(): void;
}

export interface ClaudeStandIn extends StandIn {
  /** Where session files go; set CLAUDE_CONFIG_DIR here before getSessionMessages or forkSession. */
  configDir: string;
}

export interface CodexStandIn extends StandIn {
  codexHome: string;
  /** Lets a reply held by `holdReply` go on. */
  release(): void;
}

export interface StandInOptions {
  /** Recording names (or paths), replayed in order: each provider process takes the next recorded process. */
  tapes: string[];
  /** Put the stand-in in this folder instead of a new temporary one. */
  dir?: string;
  /** The executable's file name (default `claude` or `codex`). */
  name?: string;
  /** Each naming run's reply waits until a releaseName() lets it go, oldest first. */
  holdName?: boolean;
  /** A naming run makes a call before it answers, as a model a message talked into it would. */
  nameToolCall?: boolean;
}

export function createClaudeStandIn(options: StandInOptions): ClaudeStandIn;
export interface CodexStandInOptions extends StandInOptions {
  /** The names `config/read` reports as the user's own MCP servers (default none). */
  userMcpServers?: string[];
  /** The first reply waits before its first part until release(). */
  holdReply?: boolean;
  /** Keep each thread request's MCP servers, environment values included, as `mcpServersWithEnv` in the log. */
  exposeMcpConfig?: boolean;
}

export function createCodexStandIn(options: CodexStandInOptions): CodexStandIn;

/** Ids of the processes running from `dir`: a stand-in's programs, started through its executable. */
export function standInProcesses(dir: string): number[];

/** The title the app shows once a stand-in named a chat whose first message is `message`. */
export function standInTitle(message: string): string;
