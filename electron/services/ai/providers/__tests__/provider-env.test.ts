// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildProviderEnv } from '../provider-env.js';

const PARENT = {
  HOME: '/Users/sam',
  USER: 'sam',
  LOGNAME: 'sam',
  PATH: '/opt/homebrew/bin:/usr/bin:/bin',
  TMPDIR: '/var/folders/x/T/',
  LANG: 'en_US.UTF-8',
  SHELL: '/bin/zsh',
  HTTPS_PROXY: 'http://proxy.example:3128',
  CLAUDE_CONFIG_DIR: '/Users/sam/.claude-work',
  CODEX_HOME: '/Users/sam/.codex-work',
  ANTHROPIC_API_KEY: 'sk-ant-stray-key',
  ANTHROPIC_AUTH_TOKEN: 'stray-token',
  CLAUDE_CODE_OAUTH_TOKEN: 'stray-oauth',
  ANTHROPIC_BASE_URL: 'https://elsewhere.example',
  CLAUDE_CODE_USE_BEDROCK: '1',
  AWS_ACCESS_KEY_ID: 'AKIASTRAY',
  OPENAI_API_KEY: 'sk-stray-openai',
  CODEX_API_KEY: 'stray-codex',
  CONDUIT_AGENT_TOKEN: 'conduit-session-token',
  NODE_OPTIONS: '--require /tmp/x.js',
  ELECTRON_RUN_AS_NODE: '1',
};

describe("the environment Conduit builds for the user's Claude and Codex", () => {
  it('keeps no provider key, token, endpoint or provider switch from the parent environment', () => {
    const env = buildProviderEnv(PARENT, 'darwin');
    for (const key of [
      'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK',
      'AWS_ACCESS_KEY_ID', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'CONDUIT_AGENT_TOKEN', 'NODE_OPTIONS', 'ELECTRON_RUN_AS_NODE',
    ]) {
      expect(env, key).not.toHaveProperty(key);
    }
    expect(Object.values(env).join(' ')).not.toMatch(/stray|AKIA|conduit-session-token/);
  });

  it("keeps what the programs need to find the user's own sign-in and run", () => {
    expect(buildProviderEnv(PARENT, 'darwin')).toEqual({
      HOME: '/Users/sam',
      USER: 'sam',
      LOGNAME: 'sam',
      PATH: '/opt/homebrew/bin:/usr/bin:/bin',
      TMPDIR: '/var/folders/x/T/',
      LANG: 'en_US.UTF-8',
      SHELL: '/bin/zsh',
      HTTPS_PROXY: 'http://proxy.example:3128',
      CLAUDE_CONFIG_DIR: '/Users/sam/.claude-work',
      CODEX_HOME: '/Users/sam/.codex-work',
    });
  });

  it('gives a locale when the app was started without one', () => {
    expect(buildProviderEnv({ HOME: '/Users/sam' }, 'darwin').LANG).toBe('en_US.UTF-8');
  });

  it('keeps the Windows variables a program needs to start', () => {
    const env = buildProviderEnv(
      { USERPROFILE: 'C:\\Users\\sam', APPDATA: 'C:\\Users\\sam\\AppData\\Roaming', SystemRoot: 'C:\\Windows', Path: 'C:\\Windows', ANTHROPIC_API_KEY: 'x' },
      'win32',
    );
    expect(env).toMatchObject({ USERPROFILE: 'C:\\Users\\sam', APPDATA: 'C:\\Users\\sam\\AppData\\Roaming', SystemRoot: 'C:\\Windows', Path: 'C:\\Windows' });
    expect(env).not.toHaveProperty('ANTHROPIC_API_KEY');
  });
});

describe('the allow list, name by name', () => {
  const POSIX_KEPT = [
    'HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'LC_CTYPE',
    'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME',
    'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE',
  ];
  const WINDOWS_ONLY = [
    'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH', 'SystemRoot', 'SystemDrive', 'windir', 'ComSpec',
    'PATHEXT', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS',
  ];
  const everything = (names: string[]) => Object.fromEntries(names.map((n) => [n, `value of ${n}`]));

  it('keeps each name the programs need on macOS and Linux, and none of the Windows-only ones', () => {
    expect(buildProviderEnv(everything([...POSIX_KEPT, ...WINDOWS_ONLY]), 'linux')).toEqual(everything(POSIX_KEPT));
  });

  it('keeps each name on Windows too, whatever its case', () => {
    const upper = Object.fromEntries([...POSIX_KEPT, ...WINDOWS_ONLY].map((n) => [n.toUpperCase(), `value of ${n}`]));
    expect(Object.keys(buildProviderEnv(upper, 'win32')).sort()).toEqual(Object.keys(upper).sort());
  });

  it("keeps the user's own locale, adds none on Windows, and skips names with no value", () => {
    expect(buildProviderEnv({ LANG: 'fr_FR.UTF-8' }, 'darwin')).toEqual({ LANG: 'fr_FR.UTF-8' });
    expect(buildProviderEnv({ USERPROFILE: 'C:\\Users\\sam' }, 'win32')).toEqual({ USERPROFILE: 'C:\\Users\\sam' });
    expect(Object.keys(buildProviderEnv({ HOME: undefined, USER: 'sam' }, 'darwin'))).toEqual(['USER', 'LANG']);
  });
});
