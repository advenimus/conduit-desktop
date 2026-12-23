import { describe, it, expect } from 'vitest';
import path from 'node:path';
import {
  ENGINE_TYPES,
  getHarness,
  isKnownEngineType,
  mcpSetupCommand,
  projectMcpConfigFiles,
} from '../cli-harnesses.js';
import { resolveAgentWorkingDir } from '../agent-working-dir.js';
import { conduitMcpLaunch } from '../conduit-mcp-launch.js';
import { standInServerScript, startsWithoutNodeOnPath } from './tool-server-start.js';

const HELPER = '/Applications/Conduit.app/Contents/Resources/agent-helper/conduit-mcp';
const launchOf = (helperPath: string) => conduitMcpLaunch(helperPath);

describe('cli harness catalog', () => {
  it('hosts only Claude Code and Codex as terminal agents', () => {
    expect(ENGINE_TYPES).toEqual(['claude-code', 'codex']);
  });

  it('rejects unknown engine ids', () => {
    expect(isKnownEngineType('claude-code')).toBe(true);
    expect(isKnownEngineType('codex')).toBe(true);
    for (const removed of ['grok', 'cursor', 'openclaw', 'gemini', 'copilot', 'opencode']) {
      expect(isKnownEngineType(removed)).toBe(false);
    }
    expect(isKnownEngineType('not-a-real-engine')).toBe(false);
    expect(isKnownEngineType('')).toBe(false);
  });

});

describe('mcp setup commands', () => {
  const p = HELPER;
  const s = '/tmp/conduit.sock';

  it('start the server with the agent helper, so no Node.js is needed', () => {
    expect(mcpSetupCommand('claude-code', launchOf(p), s)).toBe(
      `claude mcp add --transport stdio --scope project conduit -e CONDUIT_SOCKET_PATH="${s}" -- "${p}"`,
    );
    expect(mcpSetupCommand('codex', launchOf(p), s)).toBe(`codex mcp add conduit --env CONDUIT_SOCKET_PATH="${s}" -- "${p}"`);
  });

  it('exposes a label for every harness', () => {
    for (const id of ENGINE_TYPES) {
      expect(getHarness(id).name.length).toBeGreaterThan(0);
      expect(mcpSetupCommand(id, launchOf(p), s).length).toBeGreaterThan(0);
    }
  });
});

describe('resolveAgentWorkingDir', () => {
  const dataDir = '/tmp/conduit-dev';
  const existing = new Set<string>(['/projects/app', '/custom/workdir']);

  it('uses an explicit cwd when it exists', () => {
    const result = resolveAgentWorkingDir({
      engineType: 'codex',
      explicitCwd: '/projects/app',
      defaultWorkingDirectory: '/custom/workdir',
      dataDir,
      exists: (p) => existing.has(p),
      mkdir: () => undefined,
    });
    expect(result).toEqual({ cwd: '/projects/app', usedManagedAgentDir: false });
  });

  it('falls back to the settings default working directory', () => {
    const result = resolveAgentWorkingDir({
      engineType: 'codex',
      explicitCwd: '/missing',
      defaultWorkingDirectory: '/custom/workdir',
      dataDir,
      exists: (p) => existing.has(p),
      mkdir: () => undefined,
    });
    expect(result).toEqual({ cwd: '/custom/workdir', usedManagedAgentDir: false });
  });

  it('creates the per-engine agent directory as the last resort', () => {
    const created: string[] = [];
    const result = resolveAgentWorkingDir({
      engineType: 'codex',
      explicitCwd: null,
      defaultWorkingDirectory: null,
      dataDir,
      exists: () => false,
      mkdir: (p) => {
        created.push(p);
      },
    });
    expect(result.usedManagedAgentDir).toBe(true);
    expect(result.cwd).toBe(path.join(dataDir, 'agent', 'codex'));
    expect(created).toEqual([result.cwd]);
  });
});

describe('projectMcpConfigFiles', () => {
  it('always writes .mcp.json', () => {
    const files = projectMcpConfigFiles('claude-code', launchOf(HELPER), '/tmp/sock', 'preview');
    const mcpJson = files.find((f) => f.relativePath === '.mcp.json');
    expect(mcpJson).toBeDefined();
    const parsed = JSON.parse(mcpJson!.contents) as {
      mcpServers: { conduit: { command: string; args: string[]; env: Record<string, string> } };
    };
    expect(parsed.mcpServers.conduit.command).toBe(HELPER);
    expect(parsed.mcpServers.conduit.args).toEqual([]);
    expect(parsed.mcpServers.conduit.env).toEqual({
      CONDUIT_SOCKET_PATH: '/tmp/sock',
      CONDUIT_ENV: 'preview',
      CONDUIT_INTERNAL_AGENT: '1',
    });
  });

  it('gives terminal agents a server that starts with no Node.js on the PATH', () => {
    const script = standInServerScript();
    try {
      for (const id of ENGINE_TYPES) {
        const [mcpJson] = projectMcpConfigFiles(id, conduitMcpLaunch(script.file), '/tmp/sock', 'preview');
        const server = (JSON.parse(mcpJson.contents) as { mcpServers: { conduit: { command: string; args: string[]; env: Record<string, string> } } }).mcpServers.conduit;
        expect(startsWithoutNodeOnPath(server)).toBe('started');
      }
    } finally {
      script.remove();
    }
  });

  it('writes .codex/config.toml for Codex, which ignores .mcp.json and passes the session token through', () => {
    const files = projectMcpConfigFiles(
      'codex',
      launchOf('/Volumes/SSD Storage/Conduit.app/Contents/Resources/agent-helper/conduit-mcp'),
      '/Users/me/Library/Application Support/conduit-dev/conduit.sock',
      'preview',
    );
    const codexToml = files.find((f) => f.relativePath === '.codex/config.toml');
    expect(codexToml?.contents).toBe(
      [
        '[mcp_servers.conduit]',
        'command = "/Volumes/SSD Storage/Conduit.app/Contents/Resources/agent-helper/conduit-mcp"',
        'args = []',
        'env_vars = ["CONDUIT_AGENT_TOKEN"]',
        '',
        '[mcp_servers.conduit.env]',
        'CONDUIT_SOCKET_PATH = "/Users/me/Library/Application Support/conduit-dev/conduit.sock"',
        'CONDUIT_ENV = "preview"',
        'CONDUIT_INTERNAL_AGENT = "1"',
        '',
      ].join('\n'),
    );

    const claudeFiles = projectMcpConfigFiles('claude-code', launchOf(HELPER), '/tmp/sock', 'preview');
    expect(claudeFiles.some((f) => f.relativePath === '.codex/config.toml')).toBe(false);
  });

  it('writes agent-specific files only for their own agent', () => {
    const claudePaths = projectMcpConfigFiles('claude-code', launchOf('/m'), '/s', 'preview').map(
      (f) => f.relativePath,
    );
    expect(claudePaths).toEqual(['.mcp.json']);
  });

  it('escapes Windows paths as TOML basic strings', () => {
    const files = projectMcpConfigFiles(
      'codex',
      launchOf('C:\\Program Files\\Conduit\\resources\\agent-helper\\conduit-mcp.exe'),
      '\\\\.\\pipe\\conduit',
      'production',
    );
    const contents = files.find((f) => f.relativePath === '.codex/config.toml')!.contents;
    expect(contents).toContain('command = "C:\\\\Program Files\\\\Conduit\\\\resources\\\\agent-helper\\\\conduit-mcp.exe"');
    expect(contents).toContain('args = []');
    expect(contents).toContain('CONDUIT_SOCKET_PATH = "\\\\\\\\.\\\\pipe\\\\conduit"');
  });
});
