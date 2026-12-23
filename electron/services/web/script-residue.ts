/**
 * What an agent's page script can leave behind in a site. Every web session shares one persistent
 * browser session, and a script on a page of an origin can register a service worker there (from a
 * same-origin script file; a blob or data URL is refused) or write the origin's Cache Storage, which
 * the site's own worker may serve as its pages' code. Both outlive the page, the tab and a restart,
 * and code they serve runs in the site's later pages, where it sees a secret Conduit fills.
 *
 * So an origin is "held" from just before an agent's script runs on a page of it, while any page that
 * may run code the agent left is open: the scripted page, every page of the origin open then, and
 * every page of it whose load a service worker handled while it was held. While held, the browser
 * refuses its service worker scripts (WebSessionManager.refusesWorkerScript). Once the last such page
 * is gone, the origin's service workers and Cache Storage are removed. The origin is written to a file
 * before the script runs and taken out only once the removal is done, so an origin a crash or a quit
 * left uncleaned is held and cleaned at the next start. Every page that holds an origin counts as a
 * page an agent ran a script in (no unasked fill, no fill on load, the Autofill button asks).
 */

import fs from 'node:fs';
import { writeAtomic } from '../secure-store/sealed-lines.js';

const LOG = '[web]';

export interface ResidueDeps {
  /** The file the origins waiting to be cleaned are kept in. */
  file(): string;
  /** Removes the origin's service workers and Cache Storage. */
  clear(origin: string): Promise<void>;
  /** Removes every origin's service workers and Cache Storage (cookies and site storage stay). */
  clearAll(): Promise<void>;
}

/** What the file says: the origins on it, or that it is not there, or can't be read. */
type OnFile = { readonly origins: readonly string[] } | 'missing' | 'unreadable';

/** The origin of a web page address; null for one with no origin a worker could live in. */
export function webOrigin(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : null;
  } catch {
    return null;
  }
}

export class ScriptResidue {
  /** Open pages that ran an agent's script, by origin. */
  private readonly open = new Map<string, number>();
  /** Origins on file and not yet cleaned; read from the file on first use. */
  private uncleanSet: Set<string> | null = null;
  /**
   * The file was missing or could not be read at start: any origin may hold residue until every
   * origin's service workers and Cache Storage are removed.
   */
  private everyOrigin = false;
  /** Counts cleanings done, so a page whose load started before one can tell it overlapped. */
  private cleanings = 0;
  private readonly cleanedAt = new Map<string, number>();
  private readonly listeners = new Set<(origin: string) => void>();

  constructor(private readonly deps: ResidueDeps) {}

  private get unclean(): Set<string> {
    if (this.uncleanSet === null) {
      const onFile = this.read();
      this.everyOrigin = typeof onFile === 'string';
      this.uncleanSet = new Set(typeof onFile === 'string' ? [] : onFile.origins);
    }
    return this.uncleanSet;
  }

  /** A position to give `heldSince`: taken when a page starts to load. */
  get mark(): number {
    return this.cleanings;
  }

  /** The origin holds what an agent's script may have left, or is being cleaned of it. */
  held(origin: string | null): boolean {
    return origin !== null && ((this.open.get(origin) ?? 0) > 0 || this.unclean.has(origin) || this.everyOrigin);
  }

  /** The origin is held now, or was cleaned after `mark`: a page whose load started at `mark` may hold residue. */
  heldSince(origin: string | null, mark: number): boolean {
    return origin !== null && (this.held(origin) || (this.cleanedAt.get(origin) ?? -1) > mark);
  }

  /** Hears every origin that becomes held. */
  onHeld(listener: (origin: string) => void): void {
    this.listeners.add(listener);
  }

  /**
   * An agent's script is about to run on a page of `origin`; call `pageGone` once with the same origin
   * when that page is gone. The origin is on file before this returns.
   */
  scripted(origin: string): void {
    const wasHeld = this.held(origin);
    if (!this.unclean.has(origin)) {
      // On file first: a save that fails throws, and nothing here changes.
      const next = new Set([...this.unclean, origin]);
      this.save(next);
      this.uncleanSet = next;
    }
    this.open.set(origin, (this.open.get(origin) ?? 0) + 1);
    if (!wasHeld) for (const listener of [...this.listeners]) listener(origin);
  }

  /** A page that ran an agent's script on `origin` is gone: once none is left, the origin is cleaned. */
  pageGone(origin: string): void {
    const left = (this.open.get(origin) ?? 1) - 1;
    if (left > 0) {
      this.open.set(origin, left);
      return;
    }
    this.open.delete(origin);
    void this.clean(origin);
  }

  /**
   * At start: cleans every origin left on file by a run that ended before it could. When the file is
   * missing or can't be read (removed, torn by a crash, or not yet written by this version), which
   * origins hold residue is not known, so every origin's service workers and Cache Storage are
   * removed and the file is written again. Never rejects.
   */
  async cleanLeftOver(): Promise<void> {
    const pending = [...this.unclean];
    if (this.everyOrigin) {
      try {
        await this.deps.clearAll();
        this.save(this.unclean);
        this.everyOrigin = false;
      } catch (err) {
        console.warn(`${LOG} could not remove what agents' page scripts may have left in every site`, { name: err instanceof Error ? err.name : 'Error' });
      }
    }
    await Promise.all(pending.filter((o) => !this.open.has(o)).map((o) => this.clean(o)));
  }

  private async clean(origin: string): Promise<void> {
    try {
      await this.deps.clear(origin);
    } catch (err) {
      // It stays on file and held, so its pages keep counting as scripted until a later start cleans it.
      console.warn(`${LOG} could not remove what an agent's page script may have left in a site`, { name: err instanceof Error ? err.name : 'Error' });
      return;
    }
    if (this.open.has(origin)) return;
    const next = new Set([...this.unclean].filter((o) => o !== origin));
    try {
      this.save(next);
    } catch (err) {
      // Still on file: it stays held, and a later start cleans it again.
      console.warn(`${LOG} could not note a site as cleaned of agent script residue`, { name: err instanceof Error ? err.name : 'Error' });
      return;
    }
    this.uncleanSet = next;
    this.cleanings += 1;
    this.cleanedAt.set(origin, this.cleanings);
  }

  private read(): OnFile {
    let text: string;
    try {
      text = fs.readFileSync(this.deps.file(), 'utf-8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
      console.warn(`${LOG} could not read the sites to clean of agent script residue`, { name: err instanceof Error ? err.name : 'Error' });
      return 'unreadable';
    }
    try {
      const raw: unknown = JSON.parse(text);
      if (!Array.isArray(raw) || raw.some((o) => typeof o !== 'string' || webOrigin(o) !== o)) return 'unreadable';
      return { origins: raw as string[] };
    } catch {
      return 'unreadable';
    }
  }

  private save(origins: ReadonlySet<string>): void {
    writeAtomic(this.deps.file(), JSON.stringify([...origins]));
  }
}
