// The environment of the user's Claude Code and Codex is built from a short allow list, never copied
// from Conduit's own. A stray ANTHROPIC_API_KEY (or a token, endpoint or cloud switch) in the parent
// environment would otherwise silently beat the user's subscription sign-in.

const COMMON = [
  'HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'LC_CTYPE',
  // Where the user's own sign-in and settings live, when moved from the default folder.
  'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME',
  // The user's network: a proxy or a company certificate.
  'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE',
];

const WINDOWS = [
  'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH', 'SystemRoot', 'SystemDrive', 'windir', 'ComSpec',
  'PATHEXT', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS',
];

const DEFAULT_LANG = 'en_US.UTF-8';

export function buildProviderEnv(
  parent: Record<string, string | undefined>,
  platform: NodeJS.Platform = process.platform,
): Record<string, string> {
  const windows = platform === 'win32';
  const allowed = new Set((windows ? [...COMMON, ...WINDOWS] : COMMON).map((k) => (windows ? k.toUpperCase() : k)));
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(parent)) {
    if (value === undefined) continue;
    if (allowed.has(windows ? key.toUpperCase() : key)) env[key] = value;
  }
  if (!windows && env.LANG === undefined) env.LANG = DEFAULT_LANG;
  return env;
}
