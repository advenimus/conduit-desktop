// The restyle suite: every screen of the app in light and dark, as pictures and as lists of controls,
// compared with a reference recorded before the look changes. Opt-in: run it by name, whole or one area
// (node scripts/verify/run.mjs restyle [--only <area>] [--match | --record]). See the README's "The
// restyle suite". The areas are in lib/restyle/areas, the longest first so two lanes end together.

import activity from '../lib/restyle/areas/activity.mjs';
import chatStates from '../lib/restyle/areas/chat-states.mjs';
import chats from '../lib/restyle/areas/chats.mjs';
import dialogs from '../lib/restyle/areas/dialogs.mjs';
import entries from '../lib/restyle/areas/entries.mjs';
import firstRun from '../lib/restyle/areas/first-run.mjs';
import home from '../lib/restyle/areas/home.mjs';
import knowledge from '../lib/restyle/areas/knowledge.mjs';
import looks from '../lib/restyle/areas/looks.mjs';
import menus from '../lib/restyle/areas/menus.mjs';
import newEntry from '../lib/restyle/areas/new-entry.mjs';
import picker from '../lib/restyle/areas/picker.mjs';
import scheduled from '../lib/restyle/areas/scheduled.mjs';
import sessions from '../lib/restyle/areas/sessions.mjs';
import settings from '../lib/restyle/areas/settings.mjs';
import sidebarSignedIn from '../lib/restyle/areas/sidebar-signed-in.mjs';
import start from '../lib/restyle/areas/start.mjs';
import tabs from '../lib/restyle/areas/tabs.mjs';
import toasts from '../lib/restyle/areas/toasts.mjs';
import vaults from '../lib/restyle/areas/vaults.mjs';

export default {
  id: 'restyle',
  title: 'Every screen in light and dark: pictures, controls and layout rules against the reference',
  optIn: true,
  keepBuild: true,
  // Each area runs light and dark side by side, so two areas at once are four windows.
  lanes: 2,
  scenarios: [
    chatStates, sidebarSignedIn, looks, vaults, home, dialogs, settings, newEntry, chats, sessions, menus, entries,
    knowledge, tabs, scheduled, activity, toasts, picker, firstRun, start,
  ],
};
