import path from 'node:path';

const DEFAULT_NAME = 'my-vault';
const NAME_MAX = 80;
const FORBIDDEN = /[<>:"/\\|?*\u0000-\u001f]/g;

/** The file name a new vault is offered with: one file name, never a path. */
function fileNameOf(name: unknown): string {
  if (typeof name !== 'string') return DEFAULT_NAME;
  const clean = path.basename(name.replace(/\\/g, '/')).replace(FORBIDDEN, '').trim().slice(0, NAME_MAX);
  return clean === '' || clean === '.' || clean === '..' ? DEFAULT_NAME : clean;
}

/** Where the new vault's save dialog starts: next to `defaultDir` when it is a full path, named `defaultName` when given. */
export function defaultSavePath(args: { defaultDir?: unknown; defaultName?: unknown }): string {
  const file = `${fileNameOf(args.defaultName)}.conduit`;
  const dir = typeof args.defaultDir === 'string' && path.isAbsolute(args.defaultDir) ? args.defaultDir : null;
  return dir === null ? file : path.join(dir, file);
}
