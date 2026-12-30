import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type OpenTarget =
  | { kind: 'url'; url: string }
  | { kind: 'path'; path: string };

/** A link whose text says something other than where it goes. */
export interface LinkQuestion {
  label: string;
  target: string;
}

export interface OpenTargetDeps {
  openExternal: (url: string) => Promise<void>;
  openPath: (target: string) => Promise<string>;
  showItemInFolder: (target: string) => void;
  exists: (target: string) => boolean;
  /** Asks the user before following a link whose text differs from its target. */
  confirm: (question: LinkQuestion) => Promise<boolean>;
  homeDir?: string;
}

const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

// A downloaded file opens with its app only when it is one of these; anything else is shown in the folder.
const DOCUMENT_EXTENSIONS = new Set([
  '.pdf', '.txt', '.log', '.md', '.csv', '.tsv', '.json', '.rtf',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.tif', '.tiff', '.heic',
  '.mp3', '.m4a', '.wav', '.ogg', '.mp4', '.m4v', '.mov', '.webm',
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.ods', '.odp',
  '.pages', '.numbers', '.key', '.epub', '.zip',
]);

const LINE_COL_SUFFIX = /:\d+(?::\d+)?$/;

/** A path on another computer (\\host\share, //host/share): even checking it exists reaches out over the network. */
function isNetworkPath(p: string): boolean {
  return /^[\\/]{2}/.test(p);
}

export function classifyTarget(raw: string, homeDir: string = os.homedir()): OpenTarget | null {
  const text = raw.trim();
  if (!text) return null;
  if (isNetworkPath(text)) return null;

  if (text === '~' || text.startsWith('~/')) {
    return { kind: 'path', path: path.join(homeDir, text.slice(1).replace(LINE_COL_SUFFIX, '')) };
  }

  if (path.isAbsolute(text)) {
    return { kind: 'path', path: text.replace(LINE_COL_SUFFIX, '') };
  }

  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return null;
  }

  if (EXTERNAL_PROTOCOLS.has(parsed.protocol)) return { kind: 'url', url: parsed.href };
  if (parsed.protocol === 'file:') {
    if (parsed.host && parsed.host !== 'localhost') return null;
    try {
      const local = fileURLToPath(parsed);
      return isNetworkPath(local) ? null : { kind: 'path', path: local };
    } catch {
      return null;
    }
  }
  return null;
}

function sameLink(label: string, raw: string, target: OpenTarget): boolean {
  const text = label.trim();
  if (text === raw.trim()) return true;
  const shown = classifyTarget(text);
  return target.kind === 'url' && shown?.kind === 'url' && shown.url === target.url;
}

/**
 * Follows a link from untrusted text (terminal output): web and mail links open in their app, local
 * files and folders are shown in the file manager and never opened. `label` is the link's visible text.
 */
export async function openTarget(raw: string, deps: OpenTargetDeps, { label }: { label?: string } = {}): Promise<void> {
  const target = classifyTarget(raw, deps.homeDir);
  if (!target) throw new Error(`Can't open this link: ${raw.slice(0, 200)}`);

  if (label && !sameLink(label, raw, target)) {
    const shown = target.kind === 'url' ? target.url : target.path;
    if (!(await deps.confirm({ label: label.trim(), target: shown }))) return;
  }

  if (target.kind === 'url') {
    await deps.openExternal(target.url);
    return;
  }

  if (!deps.exists(target.path)) throw new Error(`Path does not exist: ${target.path}`);
  deps.showItemInFolder(target.path);
}

/** Opens a file a web page downloaded: documents open with their app, anything else is shown in its folder. */
export async function openDownloadedFile(filePath: string, deps: Pick<OpenTargetDeps, 'openPath' | 'showItemInFolder'>): Promise<void> {
  if (isNetworkPath(filePath)) throw new Error('A file on the network is not opened from here.');
  if (!DOCUMENT_EXTENSIONS.has(path.extname(filePath).toLowerCase())) {
    deps.showItemInFolder(filePath);
    return;
  }
  const errMsg = await deps.openPath(filePath);
  if (errMsg) throw new Error(errMsg);
}
