// How Conduit starts the user's Claude Code or Codex. An npm install on Windows is a .cmd file, which
// runs only through cmd.exe; Node joins the file and its arguments with spaces for it, so the path
// (often under a user folder with a space) and each argument are quoted here.

export interface ProgramCommand {
  readonly file: string;
  readonly args: string[];
  readonly shell: boolean;
}

const quoteForCmd = (text: string): string => `"${text.replace(/"/g, '""')}"`;

export function programCommand(executable: string, args: readonly string[], platform: NodeJS.Platform = process.platform): ProgramCommand {
  const shell = platform === 'win32' && executable.toLowerCase().endsWith('.cmd');
  if (!shell) return { file: executable, args: [...args], shell: false };
  return { file: quoteForCmd(executable), args: args.map(quoteForCmd), shell: true };
}
