import { start } from './sections-start.mjs';
import { modes, list, rewind } from './sections-chats.mjs';
import { sessions, reach, paused, pausedLock, scheduled, settings, errors, terminal } from './sections-more.mjs';
import { ownerNotes } from './sections-owner-notes.mjs';

export const SECTIONS = [start, modes, list, rewind, sessions, reach, paused, pausedLock, scheduled, settings, errors, terminal, ownerNotes];
