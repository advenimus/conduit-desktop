/**
 * Replaces vault secret values found in text an agent is about to read (terminal screens, command
 * output, page content) with a ref or a placeholder, whole or line by line for a key file, as typed or
 * percent- or form-encoded. Best effort: it cannot see screenshots, and an agent that encodes a value
 * on purpose gets past it. It stops accidents, not a hostile agent; the secret typing rule is what
 * keeps secrets from agents.
 */

import { readEmbedded } from '../knowledge/kb-model.js';
import { CannotOpenError } from '../vault/crypto.js';
import { formatSecretRef } from './secret-refs.js';
import { encodedVariants, MIN_SCRUB_LENGTH, partsToFind, publicKeysIn } from './secret-variants.js';

interface ScrubEntry {
  id: string;
  name: string;
  entry_type: string;
  config: unknown;
}

export interface ScrubVault {
  isUnlocked(): boolean;
  /** Equal stamps mean the entries read the same; null when that cannot be told. */
  contentStamp(): string | null;
  listEntries(): ScrubEntry[];
  getEntry(id: string): { password: string | null; private_key?: string | null };
}

interface Needle {
  value: string;
  replacement: string;
}

function replacementFor(entry: ScrubEntry): string {
  if (entry.entry_type === 'credential' && readEmbedded(entry.config)) return formatSecretRef(entry.id, entry.name);
  return entry.entry_type === 'credential' ? `[credential: ${entry.name}]` : `[password: ${entry.name}]`;
}

/** A needle with its place in the list, which decides between two of the same length. */
interface Ranked extends Needle {
  readonly order: number;
}

/** Longest first, so a secret that contains another is replaced whole. */
const longestFirst = (a: Ranked, b: Ranked): number => b.value.length - a.value.length || a.order - b.order;

/** Where a needle stands in a text. */
interface Place {
  readonly at: number;
  readonly needle: Ranked;
}

/** Every value is at least this long, so its first characters can be looked up at each place of a text. */
const HEAD_LENGTH = MIN_SCRUB_LENGTH;
const HASHES = 1 << 16;

/** A cheap number from the three characters at `at`; most places in a text share it with no value. */
function hashAt(text: string, at: number): number {
  return ((text.charCodeAt(at) * 31 + text.charCodeAt(at + 1)) * 31 + text.charCodeAt(at + 2)) & (HASHES - 1);
}

/** Values that begin alike: what comes next in all of them, the one that ends there, and the others by their next character. */
interface Branch {
  readonly shared: string;
  readonly ends: Ranked | null;
  readonly next: ReadonlyMap<string, Branch>;
}

const NO_BRANCHES: ReadonlyMap<string, Branch> = new Map();

function groupBy(needles: readonly Ranked[], keyOf: (value: string) => string): Map<string, Ranked[]> {
  const groups = new Map<string, Ranked[]>();
  for (const needle of needles) {
    const key = keyOf(needle.value);
    const group = groups.get(key);
    if (group) group.push(needle);
    else groups.set(key, [needle]);
  }
  return groups;
}

/** The branch of values that are the same up to `from` and all differ from each other. */
function branchOf(needles: readonly Ranked[], from: number): Branch {
  const first = needles[0].value;
  // Nearly every value: nothing else begins like it.
  if (needles.length === 1) return { shared: first.slice(from), ends: needles[0], next: NO_BRANCHES };
  let to = first.length;
  for (const { value } of needles) {
    let at = from;
    while (at < to && value[at] === first[at]) at++;
    to = at;
  }
  const longer = needles.filter(({ value }) => value.length > to);
  return {
    shared: first.slice(from, to),
    ends: needles.find(({ value }) => value.length === to) ?? null,
    next: new Map([...groupBy(longer, (value) => value[to])].map(([sign, group]) => [sign, branchOf(group, to)])),
  };
}

interface Table {
  readonly hashes: Uint8Array;
  readonly byHead: ReadonlyMap<string, Branch>;
}

function tableOf(needles: readonly Needle[]): Table {
  const byValue = new Map<string, Ranked>();
  needles.forEach((needle, order) => {
    if (!byValue.has(needle.value)) byValue.set(needle.value, { ...needle, order });
  });
  const hashes = new Uint8Array(HASHES);
  for (const value of byValue.keys()) hashes[hashAt(value, 0)] = 1;
  const heads = groupBy([...byValue.values()], (value) => value.slice(0, HEAD_LENGTH));
  return { hashes, byHead: new Map([...heads].map(([head, group]) => [head, branchOf(group, HEAD_LENGTH)])) };
}

/** A fixed set of values, with the table that finds them in a text; the table is only ever made from this set. */
class KnownValues {
  private table: Table | null = null;

  constructor(private readonly needles: readonly Needle[]) {}

  /** Every place where a value stands, also inside another, in one pass over the text. */
  placesIn(text: string): Place[] {
    if (this.needles.length === 0) return [];
    const { hashes, byHead } = (this.table ??= tableOf(this.needles));
    const places: Place[] = [];
    for (let at = 0; at <= text.length - HEAD_LENGTH; at++) {
      if (hashes[hashAt(text, at)] === 0) continue;
      let from = at + HEAD_LENGTH;
      let branch = byHead.get(text.slice(at, from));
      while (branch && text.startsWith(branch.shared, from)) {
        from += branch.shared.length;
        if (branch.ends) places.push({ at, needle: branch.ends });
        branch = branch.next.get(text.charAt(from));
      }
    }
    return places;
  }
}

const NO_VALUES = new KnownValues([]);

type ValuesById = ReadonlyMap<string, readonly Needle[]>;

/** Kept per vault object, not per vault: two of them can hold copies of one vault. */
interface Known {
  /** The stamp the entries were last read at. */
  readonly stamp: string | null;
  readonly all: KnownValues;
  /** Each entry's values from the last time it could be read: they stay hidden while it cannot. */
  readonly values: ValuesById;
  /** Entries whose last read failed but may work at the next check, with nothing changed. */
  readonly retry: readonly ScrubEntry[];
}

const NOTHING_KNOWN: Known = { stamp: null, all: NO_VALUES, values: new Map(), retry: [] };

function needlesFor(vault: ScrubVault, entry: ScrubEntry): Needle[] {
  const { password, private_key } = vault.getEntry(entry.id);
  const replacement = replacementFor(entry);
  return [password, private_key]
    .filter((value): value is string => !!value && value.length >= MIN_SCRUB_LENGTH)
    .flatMap(partsToFind)
    // An address the agent reads can carry the value encoded (a form sent with GET).
    .flatMap((part) => encodedVariants(part).map((value) => ({ value, replacement })));
}

interface ReadEntries {
  readonly values: ValuesById;
  readonly unread: readonly ScrubEntry[];
  /** The unread ones without those the held key does not open: they need another key or other data. */
  readonly retry: readonly ScrubEntry[];
}

/** Ids already logged, per vault object: some callers make a new scrubber for each check. */
const loggedUnread = new WeakMap<ScrubVault, Set<string>>();

/** The message of the error and the entry's name stay out of the log: both can hold what the user typed. */
function logUnread(vault: ScrubVault, id: string, err: unknown): void {
  const logged = loggedUnread.get(vault) ?? new Set<string>();
  if (logged.has(id)) return;
  loggedUnread.set(vault, logged.add(id));
  console.warn('[secret-scrubber] an entry could not be read, so its current value may not be hidden from agents', {
    id,
    error: err instanceof Error ? err.name : 'Error',
  });
}

function readEntries(vault: ScrubVault, entries: readonly ScrubEntry[]): ReadEntries {
  const values = new Map<string, readonly Needle[]>();
  const unread: ScrubEntry[] = [];
  const retry: ScrubEntry[] = [];
  for (const entry of entries) {
    try {
      values.set(entry.id, needlesFor(vault, entry));
      loggedUnread.get(vault)?.delete(entry.id);
    } catch (err) {
      logUnread(vault, entry.id, err);
      unread.push(entry);
      if (!(err instanceof CannotOpenError)) retry.push(entry);
    }
  }
  return { values, unread, retry };
}

/** Both sets of values: inside a transaction either may turn out to be the one that stays. */
function withBoth(known: ValuesById, read: ValuesById): ValuesById {
  const both = new Map(known);
  for (const [id, needles] of read) {
    const before = both.get(id) ?? [];
    const had = new Set(before.map(({ value }) => value));
    both.set(id, [...before, ...needles.filter(({ value }) => !had.has(value))]);
  }
  return both;
}

function placesOf(needle: Ranked, text: string): Place[] {
  const places: Place[] = [];
  let at = needle.value ? text.indexOf(needle.value) : -1;
  for (; at !== -1; at = text.indexOf(needle.value, at + 1)) places.push({ at, needle });
  return places;
}

/** `after`: the needle whose replacement the text is; only those that come after it are looked for in there. */
function replaceIn(text: string, known: KnownValues, extra: readonly Needle[], after: Ranked | null = null): string {
  const places = extra
    .flatMap((needle, i) => placesOf({ ...needle, order: i - extra.length }, text))
    .concat(known.placesIn(text))
    .filter(({ needle }) => after === null || longestFirst(after, needle) < 0);
  if (places.length === 0) return text;

  const shown = publicKeysIn(text);
  const taken = new Uint8Array(text.length);
  const kept = places
    .filter(({ at, needle }) => !shown.some(({ from, to }) => at >= from && at + needle.value.length <= to))
    .sort((a, b) => longestFirst(a.needle, b.needle))
    .filter(({ at, needle }) => {
      const end = at + needle.value.length;
      // Those kept before are as long or longer, so one that overlaps this one covers its first or last character.
      if (taken[at] || taken[end - 1]) return false;
      taken.fill(1, at, end);
      return true;
    })
    .sort((a, b) => a.at - b.at);

  let out = '';
  let from = 0;
  for (const { at, needle } of kept) {
    // The name in a replacement can hold another value.
    out += text.slice(from, at) + replaceIn(needle.replacement, known, extra, needle);
    from = at + needle.value.length;
  }
  return out + text.slice(from);
}

export class SecretScrubber {
  private cache = new WeakMap<ScrubVault, Known>();

  /** Drops every cached value; call on lock. */
  clear(): void {
    this.cache = new WeakMap();
  }

  private valuesOf(vault: ScrubVault): KnownValues {
    if (!vault.isUnlocked()) {
      this.cache.delete(vault);
      return NO_VALUES;
    }
    const stamp = vault.contentStamp();
    const known = this.cache.get(vault) ?? NOTHING_KNOWN;
    const unchanged = stamp !== null && known.stamp === stamp;
    if (unchanged && known.retry.length === 0) return known.all;

    const read = readEntries(vault, unchanged ? known.retry : vault.listEntries());
    if (unchanged && read.values.size === 0 && read.retry.length === known.retry.length) return known.all;

    const kept = read.unread.map((entry) => [entry.id, known.values.get(entry.id) ?? []] as const);
    const values = new Map([...(unchanged ? known.values : []), ...kept, ...read.values]);
    const all = new KnownValues([...values.values()].flat());
    if (stamp !== null) {
      this.cache.set(vault, { stamp, all, values, retry: read.retry });
    } else {
      const both = withBoth(known.values, read.values);
      this.cache.set(vault, { ...known, all: new KnownValues([...both.values()].flat()), values: both });
    }
    return all;
  }

  scrub(vault: ScrubVault, text: string, extra: readonly Needle[] = []): string {
    return replaceIn(text, this.valuesOf(vault), extra);
  }

  /** Scrubs every string inside a JSON-like value; the vault is asked for its values once, at the first string. */
  scrubDeep<T>(vault: ScrubVault, value: T, extra: readonly Needle[] = []): T {
    let known: KnownValues | null = null;
    const deep = (part: unknown): unknown => {
      if (typeof part === 'string') return replaceIn(part, (known ??= this.valuesOf(vault)), extra);
      if (Array.isArray(part)) return part.map(deep);
      if (part && typeof part === 'object') return Object.fromEntries(Object.entries(part).map(([k, v]) => [k, deep(v)]));
      return part;
    };
    return deep(value) as T;
  }
}
