/**
 * The memory record (spec Part 3, M4.1): a hidden document whose text and revisions are sealed with
 * the vault's key. Pure: no Node or DOM imports, so the window can share the shapes and rules.
 */

export const MEMORY_NAME = 'Memory';
export const MEMORY_TEXT_MAX = 300;

export type MemoryAbout = 'you' | 'vault';

export interface MemoryEditor {
  kind: 'agent' | 'user';
  /** The agent's display name ("Claude", "Codex"). */
  name?: string;
  /** The account's name; team vaults only. */
  person?: string;
  device?: 'desktop' | 'ios';
}

/** The user at this computer, as their own changes in Settings and Undo record them. */
export const DESKTOP_USER: MemoryEditor = { kind: 'user', device: 'desktop' };

export interface MemoryMeta {
  v: 1;
  about: MemoryAbout;
  author: MemoryEditor;
  last_editor: MemoryEditor & { at: string };
  reviewed_at?: string;
}

/** The UTF-8 text sealed for one memory: `m1:` and base64 of AES-256-GCM output (memory contract section 3). */
export type Sealed = string;

export interface MemoryRevision {
  at: string;
  author: MemoryEditor;
  reason?: string;
  text: Sealed;
}

export const MEMORY_META_KEY = 'memory';
export const MEMORY_TEXT_KEY = 'memory_text';
export const MEMORY_HISTORY_KEY = 'memory_history';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function configOf(config: unknown): Record<string, unknown> | null {
  if (typeof config === 'string') {
    try {
      return configOf(JSON.parse(config));
    } catch {
      return null;
    }
  }
  return isPlainObject(config) ? config : null;
}

/** The memory metadata of an entry's config; null when the entry is not a memory. */
export function readMemory(config: unknown): MemoryMeta | null {
  const memory = configOf(config)?.[MEMORY_META_KEY];
  return isPlainObject(memory) ? (memory as unknown as MemoryMeta) : null;
}

const isEditor = (value: unknown): boolean => isPlainObject(value) && (value.kind === 'agent' || value.kind === 'user');

/** Metadata in the contract's shape. Another device's malformed memory stays hidden and untouched, and is never read. */
export function isWellFormedMemory(meta: MemoryMeta): boolean {
  const { about, author, last_editor: last, reviewed_at: reviewed } = meta as Partial<Record<keyof MemoryMeta, unknown>>;
  return (about === 'you' || about === 'vault') && isEditor(author) && isEditor(last) && typeof (last as { at?: unknown }).at === 'string'
    && (reviewed === undefined || typeof reviewed === 'string');
}

export function isMemoryEntry(entry: { entry_type: string; config: unknown }): boolean {
  return entry.entry_type === 'document' && readMemory(entry.config) !== null;
}

export function readSealedText(config: unknown): Sealed | null {
  const text = configOf(config)?.[MEMORY_TEXT_KEY];
  return typeof text === 'string' ? text : null;
}

export function readMemoryHistory(config: unknown): MemoryRevision[] {
  const raw = configOf(config)?.[MEMORY_HISTORY_KEY];
  if (!Array.isArray(raw)) return [];
  return raw.filter((r): r is MemoryRevision => isPlainObject(r) && typeof r.text === 'string' && typeof r.at === 'string' && isPlainObject(r.author));
}

/** Why a memory text cannot be saved; null when it can. */
export function memoryTextProblem(text: string): string | null {
  if (text.trim() === '') return 'A memory needs some text.';
  if (/[\r\n\u2028\u2029]/.test(text)) return 'A memory is one line. Save each fact as its own memory.';
  if (Array.from(text).length > MEMORY_TEXT_MAX) return `A memory is at most ${MEMORY_TEXT_MAX} characters. Keep it short.`;
  return null;
}

const SHORT_DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

/** Who saved or last changed a memory, and when: "Saved by Chris's agent, Dec 12" (spec M4.6). */
export function savedByLabel(editor: MemoryEditor, at: string): string {
  const person = editor.person?.trim();
  const agent = editor.name?.trim();
  const who = editor.kind === 'agent'
    ? (person ? `${person}'s agent` : agent || 'an agent')
    : (person || 'a person');
  const when = new Date(at);
  // A time another device wrote badly drops the date, never the memory.
  return Number.isNaN(when.getTime()) ? `Saved by ${who}` : `Saved by ${who}, ${SHORT_DATE.format(when)}`;
}

/** `waiting`: a team memory an agent saved or changed, which waits for a person to keep it (M4.5). */
export type SavedChange = { action: 'saved'; vault: { id: string; name: string }; memory_id: string; text: string; at: string; waiting?: true };
export type EditedChange = { action: 'edited'; vault: { id: string; name: string }; memory_id: string; text: string; at: string; before: string; waiting?: true };
/** `last_editor` and `reviewed_at` as the memory had them, so Undo makes it again as it was; `masked`: its text held a plaintext secret the note does not keep. */
export type ForgottenChange = {
  action: 'forgotten'; vault: { id: string; name: string }; memory_id: string; text: string; about: MemoryAbout; author: MemoryEditor;
  last_editor?: MemoryEditor & { at: string }; reviewed_at?: string; masked?: true;
};

/** Repeats merged into one memory: it keeps the first id's place and the others are forgotten. */
export interface TidyMerge {
  vault: { id: string; name: string };
  memory_id: string;
  text: string;
  /** The edit that gave the memory its text; null when it already had that text. */
  edit: EditedChange | null;
  absorbed: ForgottenChange[];
}

/** One tidy: every merge and every drop, undone together (spec M4.4, M4.5). */
export type TidiedChange = { action: 'tidied'; merged: TidyMerge[]; dropped: ForgottenChange[] };

/**
 * One change an agent made, as the chat's note shows it and its Undo reverses it (spec M4.5). It
 * holds all Undo needs, so Undo works after a restart. `at` is the change's time: Undo refuses
 * once the memory changed again.
 */
export type MemoryChange = SavedChange | EditedChange | ForgottenChange | TidiedChange;

/** A memory on the Home "Agent learnings" card: opened text, for the window to show (spec M4.5). */
export interface HomeMemory {
  id: string;
  vault: { id: string; name: string };
  about: MemoryAbout;
  text: string;
  /** The agent that saved or changed it ("Claude", "Codex"). */
  agent: string;
  /** Team memories: the person whose agent it was. */
  person?: string;
  /** When it was saved or last changed. */
  at: string;
  /** A team memory an agent wrote or changed that no person has kept yet (M4.5). */
  waitingForReview: boolean;
}

/** The name the new personal vault is offered with when a user has no memory home (spec M4.9). */
export const HOME_OFFER_NAME = 'My memories';
