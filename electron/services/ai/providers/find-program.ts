// Finds the user's own Claude Code or Codex. An app started from Finder or the Dock may not have the
// shell's PATH, so the folders the installers use are searched as well.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProviderProgram } from './provider-versions.js';

const HOME_FOLDERS: Record<ProviderProgram, string[]> = {
  claude: ['.local/bin', '.claude/local', '.npm-global/bin', '.volta/bin', '.bun/bin'],
  codex: ['.local/bin', '.npm-global/bin', '.volta/bin', '.bun/bin', '.cargo/bin'],
};

const POSIX_SYSTEM_FOLDERS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];

function windowsFolders(env: Record<string, string | undefined>, home: string): string[] {
  return [
    path.win32.join(home, '.local', 'bin'),
    ...(env.APPDATA ? [path.win32.join(env.APPDATA, 'npm')] : []),
  ];
}

function fileNames(program: ProviderProgram, platform: NodeJS.Platform): string[] {
  return platform === 'win32' ? [`${program}.exe`, `${program}.cmd`] : [program];
}

function canRun(file: string, platform: NodeJS.Platform): boolean {
  try {
    if (!fs.statSync(file).isFile()) return false;
    if (platform !== 'win32') fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export interface FindProgramOptions {
  env?: Record<string, string | undefined>;
  home?: string;
  platform?: NodeJS.Platform;
  /** Folders outside the home folder; defaults to the platform's usual ones. */
  systemFolders?: string[];
}

/** The program's full path: the first match on PATH, else in a known install folder; null when none. */
export function findProgram(program: ProviderProgram, options: FindProgramOptions = {}): string | null {
  const env = options.env ?? process.env;
  const home = options.home ?? os.homedir();
  const platform = options.platform ?? process.platform;
  const join = platform === 'win32' ? path.win32.join : path.posix.join;
  const pathValue = env.PATH ?? env.Path ?? '';
  const onPath = pathValue.split(platform === 'win32' ? ';' : ':').filter((d) => d !== '');
  const known = platform === 'win32'
    ? windowsFolders(env, home)
    : [...HOME_FOLDERS[program].map((d) => join(home, d)), ...(options.systemFolders ?? POSIX_SYSTEM_FOLDERS)];
  for (const folder of [...onPath, ...known]) {
    for (const name of fileNames(program, platform)) {
      const file = join(folder, name);
      if (canRun(file, platform)) return file;
    }
  }
  return null;
}
