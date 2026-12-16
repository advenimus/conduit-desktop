/**
 * What a tab's page holds of the secrets typed into it, by an agent or by Conduit's own fill.
 *
 * A page holds a secret while a typed value is still there to read: in a form field, an attribute, the
 * page's text, an open shadow root or a same-origin frame. A value typed as keys can land anywhere (a
 * terminal drawn on a canvas, a frame from another origin), so it counts as there until the page is
 * replaced; so does a fill still on its way. Before an agent's request decides whether to ask, and when
 * a single-page app changes its route, the page is checked in a world of Conduit's own, and when no
 * value is left the mark ends.
 *
 * The limits that keep a secret in the page (the copy guard, the clipboard write refusal) exist to stop
 * an agent carrying it out, so they start once an agent's request reaches the page, before that request
 * runs. A page only the user uses is never limited.
 */

import { COPY_GUARD_WORLD, copyGuardScript } from './copy-guard.js';

export interface PageFrame {
  executeJavaScriptInIsolatedWorld(world: number, scripts: { code: string }[]): Promise<unknown>;
}

const LOG = '[web]';

const PRESENCE = `(function (values) {
  var holds = function (text) {
    if (typeof text !== 'string' || text === '') return false;
    for (var i = 0; i < values.length; i++) if (text.indexOf(values[i]) !== -1) return true;
    return false;
  };
  var inTree = function (root) {
    var all = root.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if ((el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && holds(el.value)) return true;
      for (var a = 0; a < el.attributes.length; a++) if (holds(el.attributes[a].value)) return true;
      if (el.shadowRoot && (holds(el.shadowRoot.textContent) || inTree(el.shadowRoot))) return true;
      if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
        var doc = null;
        try { doc = el.contentDocument; } catch (e) { doc = null; }
        if (doc && inDocument(doc)) return true;
      }
    }
    return false;
  };
  var inDocument = function (doc) {
    var top = doc.documentElement;
    if (!top) return false;
    if (holds(top.textContent) || (doc.body && holds(doc.body.innerText))) return true;
    return inTree(doc);
  };
  return inDocument(document);
})`;

/** The script that says whether the page still holds any of `values`. */
export function presenceScript(values: readonly string[]): string {
  return `${PRESENCE}(${JSON.stringify(values)});`;
}

const warn = (what: string, err: unknown): void => {
  console.warn(`${LOG} ${what}`, { name: err instanceof Error ? err.name : 'Error' });
};

export class PageSecret {
  private marked = false;
  private values: string[] = [];
  /** A value went in as keys: the page holds it until it is replaced. */
  private typedAsKeys = false;
  /** Fills sent and not yet done, by the value each types. */
  private fillsPending: string[] = [];
  private reached = false;
  private guardSent = 0;
  private guardDone = 0;
  private guardReady: Promise<void> = Promise.resolve();
  /** Changes with every new page and every mark that ends, so a late answer about an earlier one changes nothing. */
  private epoch = 0;
  /** Changes with every mark, so a check that started before one ends nothing. */
  private marks = 0;
  /** The values typed into the page before this one, kept for one page: a form sent with GET carries them into the next address. */
  carried: readonly string[] = [];

  constructor(private readonly frame: () => PageFrame | null) {}

  /** A secret was typed into the page: what an agent reads of it could show the secret. */
  get held(): boolean {
    return this.marked;
  }

  /** The values typed into the page now. */
  get typed(): readonly string[] {
    return this.values;
  }

  /** The page holds a secret and an agent's request reached it: the copy guard and the clipboard refusal apply. */
  get limited(): boolean {
    return this.marked && this.reached;
  }

  /** An agent's request reached the page, and its copy guard runs with every value typed so far. */
  get ready(): boolean {
    return this.reached && this.guardDone >= this.values.length;
  }

  /**
   * `how`: 'fill' for a fill whose end is reported with `filled`, 'keys' for text typed where focus is.
   * On a page an agent reached, the copy guard gets the values in this same turn, before the caller
   * sends them.
   */
  mark(values: readonly string[], how: 'fill' | 'keys'): void {
    const added = values.filter((v) => v !== '');
    this.marked = true;
    this.marks += 1;
    this.values = [...this.values, ...added];
    if (how === 'keys') this.typedAsKeys = true;
    else this.fillsPending = [...this.fillsPending, ...added];
    if (this.reached) this.sendGuard();
  }

  /** A fill that typed `text` is done: each value in it is in a field, or nowhere. */
  filled(text: string): void {
    this.fillsPending = this.fillsPending.filter((v) => !text.includes(v));
  }

  /** An agent's request reaches the page; resolves once its copy guard runs with every value typed. */
  reach(): Promise<void> {
    this.reached = true;
    this.sendGuard();
    return this.guardReady;
  }

  /** Ends the mark when no value typed into the page is left there to read. Never rejects. */
  async recheck(): Promise<void> {
    const frame = this.frame();
    if (!this.marked || frame === null || !this.checkable()) return;
    const at = { epoch: this.epoch, marks: this.marks };
    let holds: unknown;
    try {
      holds = await frame.executeJavaScriptInIsolatedWorld(COPY_GUARD_WORLD, [{ code: presenceScript(this.values) }]);
    } catch (err) {
      warn('could not check whether a page still holds a typed secret', err);
      return;
    }
    if (holds !== false || at.epoch !== this.epoch || at.marks !== this.marks || !this.checkable()) return;
    this.marked = false;
    this.values = [];
    this.startOver();
  }

  /** The tab loaded another document: nothing of the last page's field values is left. */
  navigated(): void {
    this.carried = this.marked ? this.values : [];
    this.marked = false;
    this.values = [];
    this.typedAsKeys = false;
    this.fillsPending = [];
    this.reached = false;
    this.startOver();
  }

  private checkable(): boolean {
    return !this.typedAsKeys && this.fillsPending.length === 0;
  }

  private startOver(): void {
    this.epoch += 1;
    this.guardSent = 0;
    this.guardDone = 0;
    this.guardReady = Promise.resolve();
  }

  private sendGuard(): void {
    const count = this.values.length;
    if (count <= this.guardSent) return;
    const added = this.values.slice(this.guardSent);
    this.guardSent = count;
    const epoch = this.epoch;
    const done = () => {
      if (epoch === this.epoch) this.guardDone = Math.max(this.guardDone, count);
    };
    const frame = this.frame();
    if (frame === null) {
      done();
      return;
    }
    const sent = frame.executeJavaScriptInIsolatedWorld(COPY_GUARD_WORLD, [{ code: copyGuardScript(added) }]).then(done, (err: unknown) => {
      done();
      warn('could not start the copy guard of a page a secret was typed into', err);
    });
    this.guardReady = Promise.all([this.guardReady, sent]).then(() => undefined);
  }
}
