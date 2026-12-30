export type ProviderProgram = 'claude' | 'codex';

/** The versions the provider stand-ins were recorded against. Raise them only after re-recording. */
export const TESTED_VERSIONS: Record<ProviderProgram, string> = {
  claude: '2.1.335',
  codex: '0.173.0',
};

/**
 * The oldest versions a chat starts on. Claude Code's follows its own stable channel, checked with real
 * chats, so a user on that channel can chat; Codex's is its recorded version.
 */
export const OLDEST_VERSIONS: Record<ProviderProgram, string> = {
  claude: '2.1.332',
  codex: '0.173.0',
};

/** tested: from the oldest supported version up to a recorded one; too-old: no chat starts; newer: chats start as usual, Settings says so; unknown: unreadable, chats start with a note. */
export type VersionJudgement = 'tested' | 'too-old' | 'newer' | 'unknown';

export function readVersion(output: string): string | null {
  return /(\d+)\.(\d+)\.(\d+)/.exec(output)?.[0] ?? null;
}

function compare(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

export function judgeVersion(program: ProviderProgram, version: string | null): VersionJudgement {
  if (version === null) return 'unknown';
  if (compare(version, OLDEST_VERSIONS[program]) < 0) return 'too-old';
  return compare(version, TESTED_VERSIONS[program]) > 0 ? 'newer' : 'tested';
}
