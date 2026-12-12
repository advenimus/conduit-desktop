/**
 * What the Settings, Memory page shows (spec M4.7). Pure: no Node or DOM imports, so the window
 * shares the shapes. The text is opened in the main process; no sealed value or key is in here.
 */

import type { MemoryAbout, MemoryEditor } from './memory-model.js';

export type VaultRole = 'admin' | 'editor' | 'viewer';

export interface OverviewMemory {
  id: string;
  about: MemoryAbout;
  text: string;
  /** Who wrote it last, and when. */
  author: MemoryEditor;
  at: string;
  /** A team memory an agent wrote or changed that no person has kept yet. */
  waitingForReview: boolean;
  /** While it waits: the last kept text chats load meanwhile (a change); null for a new memory, which no chat loads. */
  keptText?: string | null;
}

export interface OverviewVault {
  id: string;
  name: string;
  kind: 'personal' | 'team';
  /** Locked or taken over: its memories are not listed. */
  locked: boolean;
  /** The user may change this vault's memories and move memories into it. */
  canWrite: boolean;
  memories: OverviewMemory[];
  /** Memories no key of the vault opens: counted, never listed or deleted. */
  unreadable: number;
  /** Characters of the kept memories: what a chat would load from this vault, before its cap. */
  kept: number;
  /** The kept memories total more than the load cap. */
  overCap: boolean;
}

export interface MemoryOverview {
  vaults: OverviewVault[];
  /** Where a memory can be moved: open, unlocked vaults the user can write. */
  moveTargets: { id: string; name: string }[];
}

export interface MemoryHomeView {
  /** The personal vaults the home can be. */
  choices: { id: string; name: string }[];
  /** The vault that holds "about you" memories now; null when the user has no personal vault. */
  current: { id: string | null; name: string; open: boolean } | null;
  /** The user picked it; otherwise it is the default. */
  chosen: boolean;
}

export interface MemorySettingsView {
  /** The "Use memory" switch of this computer. */
  useMemory: boolean;
  home: MemoryHomeView;
}

/** "Claude", "Chris's agent" in a team vault, "You" for the user's own edit, or the person's name. */
export function editorLabel(editor: MemoryEditor): string {
  if (editor.kind === 'agent') return editor.person ? `${editor.person}'s agent` : (editor.name ?? 'An agent');
  return editor.person ?? 'You';
}
