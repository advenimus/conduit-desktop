import { start } from './sections-start.mjs';
import { modes, list, rewind } from './sections-chats.mjs';
import { sessions, reach, paused, pausedLock, scheduled, settings, errors, terminal } from './sections-more.mjs';
import { ownerNotes } from './sections-owner-notes.mjs';
import { footerMove } from './sections-footer-move.mjs';
import { chatlistPolish } from './sections-chatlist-polish.mjs';
import { chatPicker } from './sections-chat-picker.mjs';

export const SECTIONS = [start, modes, list, rewind, sessions, reach, paused, pausedLock, scheduled, settings, errors, terminal, ownerNotes, footerMove, chatPicker, chatlistPolish];
