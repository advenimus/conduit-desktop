/**
 * What a tab's page holds of the secrets typed into it, by an agent or by Conduit's own fill.
 *
 * A page holds a secret from the moment one is typed into it until a new document replaces it. Only
 * one kind of mark may end sooner, when a single-page app signs in without a new document: one whose
 * every value went in by a fill into a password field that Conduit saw finish and noted in its own
 * world (field-fill.ts), with no agent input since that could change text in the page, and that a check
 * in Conduit's world finds gone: every noted field has left the page unedited, and no value is in a
 * form field, an attribute, the page's text, an open shadow root, a same-origin frame, the address
 * or the title. A value typed as keys, filled into any other field, filled into a page an agent ran a
 * script in, or still on its way, stays until the page is replaced: what holds it, or how it was
 * changed, is out of Conduit's sight.
 *
 * The browser puts back what was typed into a page's text fields when the tab goes back to it, into a
 * new document: values a tab typed anywhere but a noted password field are kept for the tab's life, and
 * a document that may be such a return holds them until Conduit's world says the browser loaded it as a
 * new page.
 *
 * The limits that keep a secret in the page (the copy guard, the clipboard write refusal) exist to stop
 * an agent carrying it out, so they start once an agent's request reaches the page, before that request
 * runs. A page only the user uses is never limited.
 *
 * Every look into the page has a time limit, so a page that does not answer (a modal dialog, a busy
 * script) holds up nothing; a look that runs out changes nothing, so the page keeps its mark.
 */

import { partsToFind } from '../secrets/secret-variants.js';
import { COPY_GUARD_WORLD, copyGuardScript } from './copy-guard.js';
import { FILLS_GLOBAL } from './field-fill.js';

export interface PageFrame {
  executeJavaScriptInIsolatedWorld(world: number, scripts: { code: string }[]): Promise<unknown>;
}

const LOG = '[web]';

/** How long one look into a page may take before the page counts as not answering. */
export const PAGE_LOOK_MS = 1500;

const PRESENCE = `(function (values) {
  var holds = function (text) {
    if (typeof text !== 'string' || text === '') return false;
    for (var i = 0; i < values.length; i++) if (text.indexOf(values[i]) !== -1) return true;
    return false;
  };
  var decoded = function (text) {
    try { return decodeURIComponent(text.replace(/\\+/g, ' ')); } catch (e) { return ''; }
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
  var href = String(location.href);
  return holds(href) || holds(decoded(href)) || holds(document.title) || inDocument(document);
})`;

/** The script that says whether the page still holds any of `values`. */
export function presenceScript(values: readonly string[]): string {
  return `${PRESENCE}(${JSON.stringify(values.flatMap(partsToFind))});`;
}

/**
 * The script that says whether a mark may end: every value of `noted` has a noted password fill, every
 * noted fill of a value in `values` has left the page with no real edit, and no value is in the page.
 */
export function endCheckScript(values: readonly string[], noted: readonly string[]): string {
  return `(function (values, noted, parts) {
  var fills = (window.${FILLS_GLOBAL} || []).filter(function (f) { return values.indexOf(f.value) !== -1; });
  for (var i = 0; i < fills.length; i++) {
    var f = fills[i];
    if (f.el.isConnected && f.el.value !== f.value && f.el.value !== '') f.edited = true;
    if (f.edited || f.el.isConnected) return false;
  }
  for (var n = 0; n < noted.length; n++) {
    if (!fills.some(function (f) { return f.value === noted[n]; })) return false;
  }
  return !${PRESENCE}(parts);
})(${JSON.stringify(values)}, ${JSON.stringify(noted)}, ${JSON.stringify(values.flatMap(partsToFind))});`;
}

/** The browser's type of the load of the page now: 0 a new page, 1 a reload, 2 a return through history. */
export const LOAD_TYPE_SCRIPT = 'performance.navigation.type;';

const NEW_PAGE_LOAD = 0;

/** Where a tab is in its history: the entry in front, and how many there are. */
export interface HistorySpot {
  readonly index: number;
  readonly length: number;
}

/**
 * Whether the document a tab just loaded is on a history entry the browser added after the last one,
 * which holds nothing to put back. Going forward to the last entry looks the same as a new page loaded
 * where an entry was ahead, so any load with entries ahead, a reload, a replace or a jump counts as a
 * possible return.
 */
export function newHistoryEntry(before: HistorySpot | null, after: HistorySpot): boolean {
  const from = before ?? { index: -1, length: 0 };
  const noneAhead = from.length === from.index + 1;
  return noneAhead && after.index === from.index + 1 && after.length === from.length + 1;
}

/**
 * How each value went into the page: 'keys' typed where focus is, 'pending' a fill on its way,
 * 'password' a noted fill into a password field, 'other' a fill into any other field or one whose end
 * is not known, 'nothing' a fill that typed nothing, 'restored' a value the browser may have put back,
 * 'leaving' one the browser may show while a load of another document is under way.
 */
type HowTyped = 'keys' | 'pending' | 'password' | 'other' | 'nothing' | 'restored' | 'leaving';

export type FillEnd = 'password' | 'other' | 'nothing';

interface Typed {
  readonly id: number;
  readonly value: string;
  readonly how: HowTyped;
}

/** Only these let a mark end before a new document. */
const ENDS_EARLY: ReadonlySet<HowTyped> = new Set(['password', 'nothing']);

/** The browser never puts a value back that went only into a password field, or nowhere. */
const NOT_PUT_BACK: ReadonlySet<HowTyped> = new Set(['password', 'nothing']);

const warn = (what: string, err: unknown): void => {
  console.warn(`${LOG} ${what}`, { name: err instanceof Error ? err.name : 'Error' });
};

const LATE = Symbol('late');

/** The page's answer, or LATE when it gave none in time. */
function withinTime<T>(answer: Promise<T>, ms: number): Promise<T | typeof LATE> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof LATE>((resolve) => {
    timer = setTimeout(() => resolve(LATE), ms);
  });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

const unique = (values: readonly string[]): string[] => [...new Set(values)];

export class PageSecret {
  private marked = false;
  private records: readonly Typed[] = [];
  private nextId = 1;
  /** Agent input that could change text reached the page since it was marked: the mark lasts until a new document. */
  private edited = false;
  /** A secret was typed into this document, or a fill put one in a field; only a new document ends this. */
  private wasGiven = false;
  /** Values typed into this tab that the browser may put back into a page the tab returns to. */
  private leftBehind: readonly string[] = [];
  /** A load of another document started and has not ended: what it may put back stays marked. */
  private leavingUnderWay = false;
  private reached = false;
  private guardSent = new Set<string>();
  private guardDone = new Set<string>();
  private guardReady: Promise<void> = Promise.resolve();
  /** Changes with every new page and every mark that ends, so a late answer about an earlier one changes nothing. */
  private epoch = 0;
  /** Changes with every mark, so a check that started before one ends nothing. */
  private marks = 0;
  /** The values typed into the page before this one, kept for one page: a form sent with GET carries them into the next address. */
  carried: readonly string[] = [];
  /** Values typed into the page loaded now whose mark ended early. */
  private ended: readonly string[] = [];
  /** Values typed into the page before this one whose mark ended early there: its scripts could still put them in the next address. */
  private endedBefore: readonly string[] = [];

  constructor(
    private readonly frame: () => PageFrame | null,
    private readonly lookMs = PAGE_LOOK_MS,
  ) {}

  /** A secret was typed into the page: what an agent reads of it could show the secret. */
  get held(): boolean {
    return this.marked;
  }

  /**
   * A secret was typed or filled into the page loaded now, whether or not the page still shows it. A
   * script can reach what the page keeps in memory (a removed field it still holds, a copy of the
   * value), which no look can, so page scripts go by this and not by `held`.
   */
  get given(): boolean {
    return this.wasGiven || this.records.some((r) => r.how === 'pending');
  }

  /** The values typed into the page now. */
  get typed(): readonly string[] {
    return unique(this.records.map((r) => r.value));
  }

  /**
   * The values the tab's address or title could show: typed into the page before this one, or into this
   * one, even when it no longer holds them. A load that is refused leaves its address on this page.
   */
  get maybeInAddress(): readonly string[] {
    return unique([...this.carried, ...this.endedBefore, ...this.ended, ...this.typed]);
  }

  /** The page holds a secret and an agent's request reached it: the copy guard and the clipboard refusal apply. */
  get limited(): boolean {
    return this.marked && this.reached;
  }

  /** An agent's request reached the page, and its copy guard runs with every value typed so far. */
  get ready(): boolean {
    return this.reached && this.typed.every((v) => this.guardDone.has(v));
  }

  /**
   * `how`: 'fill' for a fill whose end is reported with `filled` or `settle`, 'keys' for text typed
   * where focus is. On a page an agent reached, the copy guard gets the values in this same turn, before
   * the caller sends them. Returns the ids of the fills, for `settle`.
   */
  mark(values: readonly string[], how: 'fill' | 'keys'): number[] {
    if (how === 'keys' && values.some((v) => v !== '')) this.wasGiven = true;
    const ids = this.add(values, how === 'fill' ? 'pending' : 'keys');
    return how === 'fill' ? ids : [];
  }

  private add(values: readonly string[], how: HowTyped): number[] {
    const added = values.filter((v) => v !== '').map((value) => ({ id: this.nextId++, value, how }));
    this.marked = true;
    this.marks += 1;
    this.records = [...this.records, ...added];
    if (this.reached) this.sendGuard();
    return added.map((r) => r.id);
  }

  /** The fills `ids` are done, each as `end` says. */
  settle(ids: readonly number[], end: FillEnd): void {
    if (end !== 'nothing' && this.records.some((r) => r.how === 'pending' && ids.includes(r.id))) this.wasGiven = true;
    this.records = this.records.map((r) => (r.how === 'pending' && ids.includes(r.id) ? { ...r, how: end } : r));
  }

  /** A fill that typed `text` is done, as `end` says: for each value in it, the oldest fill of that value on its way. */
  filled(text: string, end: FillEnd): void {
    const ids = unique(this.records.filter((r) => r.how === 'pending' && text.includes(r.value)).map((r) => r.value))
      .map((value) => this.records.find((r) => r.how === 'pending' && r.value === value)!.id);
    this.settle(ids, end);
  }

  /** Agent input that could change text in the page reached it: a mark it has ends only with a new document. */
  agentEdited(): void {
    if (this.marked) this.edited = true;
  }

  /**
   * An agent's request reaches the page; resolves once its copy guard runs with every value typed, or
   * when the page gives no answer in time (false then; the guard still starts when the page answers).
   */
  async reach(): Promise<boolean> {
    this.reached = true;
    this.sendGuard();
    return (await withinTime(this.guardReady, this.lookMs)) !== LATE;
  }

  /** Ends the mark when it may end early and the page no longer holds its values. Never rejects. */
  async recheck(): Promise<void> {
    if (this.records.some((r) => r.how === 'restored')) await this.classify();
    const frame = this.frame();
    if (!this.marked || frame === null || !this.checkable()) return;
    const at = { epoch: this.epoch, marks: this.marks };
    const values = this.typed;
    const noted = unique(this.records.filter((r) => r.how === 'password').map((r) => r.value));
    const ends = await this.look(frame, endCheckScript(values, noted), 'could not check whether a page still holds a typed secret');
    if (ends !== true || at.epoch !== this.epoch || at.marks !== this.marks || !this.checkable()) return;
    this.marked = false;
    this.ended = unique([...this.ended, ...values]);
    this.records = [];
    this.startOver();
  }

  /**
   * The tab starts to load another document: one that may be a return to an earlier page counts as
   * holding what the browser could put back from the moment the browser could show it.
   */
  leaving(): void {
    this.leavingUnderWay = true;
    this.markRestorable('leaving');
  }

  /**
   * The tab loaded another document. `newEntry`: the browser added it to the tab's history after the
   * last page, so it can hold nothing the browser put back.
   */
  navigated(newEntry: boolean): void {
    this.leavingUnderWay = false;
    const own = this.records.filter((r) => r.how !== 'leaving');
    this.carried = unique(own.map((r) => r.value));
    this.leftBehind = unique([...this.leftBehind, ...own.filter((r) => !NOT_PUT_BACK.has(r.how) || this.edited).map((r) => r.value)]);
    this.marked = false;
    this.endedBefore = this.ended;
    this.ended = [];
    this.records = [];
    this.edited = false;
    this.wasGiven = false;
    this.reached = false;
    this.startOver();
    if (newEntry || !this.markRestorable('restored')) return;
    void this.classify();
  }

  /**
   * The tab stopped loading: no other document is on its way, so nothing is shown in its place; a
   * document marked as a possible return is looked at again.
   */
  loaded(): void {
    this.leavingUnderWay = false;
    if (this.records.some((r) => r.how === 'leaving')) this.drop('leaving');
    if (this.records.some((r) => r.how === 'restored')) void this.classify();
  }

  /** Marks the values the browser may put back; false when there are none. */
  private markRestorable(how: 'restored' | 'leaving'): boolean {
    const values = this.leftBehind.filter((v) => !this.records.some((r) => r.how === how && r.value === v));
    if (values.length > 0) this.add(values, how);
    return values.length > 0;
  }

  /** Drops the values marked as `how`; a page that then holds none holds no secret. */
  private drop(how: 'restored' | 'leaving'): void {
    this.records = this.records.filter((r) => r.how !== how);
    if (this.records.length > 0) return;
    this.marked = false;
    this.edited = false;
    this.startOver();
  }

  /** Drops what the browser could have put back once the page says it loaded as a new page. */
  private async classify(): Promise<void> {
    const frame = this.frame();
    if (frame === null || this.leavingUnderWay) return;
    const epoch = this.epoch;
    const type = await this.look(frame, LOAD_TYPE_SCRIPT, 'could not ask a page how it was loaded');
    if (type !== NEW_PAGE_LOAD || epoch !== this.epoch || this.leavingUnderWay) return;
    this.drop('restored');
  }

  /** Runs `code` in Conduit's world; LATE when the page gives no answer in time, null when it fails. */
  private async look(frame: PageFrame, code: string, failure: string): Promise<unknown> {
    try {
      const answer = await withinTime(frame.executeJavaScriptInIsolatedWorld(COPY_GUARD_WORLD, [{ code }]), this.lookMs);
      if (answer === LATE) console.warn(`${LOG} a page did not answer in time; it keeps holding what was typed into it`);
      return answer;
    } catch (err) {
      warn(failure, err);
      return null;
    }
  }

  private checkable(): boolean {
    return !this.edited && this.records.every((r) => ENDS_EARLY.has(r.how));
  }

  private startOver(): void {
    this.epoch += 1;
    this.guardSent = new Set();
    this.guardDone = new Set();
    this.guardReady = Promise.resolve();
  }

  private sendGuard(): void {
    const added = this.typed.filter((v) => !this.guardSent.has(v));
    if (added.length === 0) return;
    for (const v of added) this.guardSent.add(v);
    const epoch = this.epoch;
    const done = () => {
      if (epoch === this.epoch) for (const v of added) this.guardDone.add(v);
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
