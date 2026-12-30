// The screen regions and Settings tabs of the capture scripts. Regions use hooks and attributes
// (data-sidebar-panel, data-tabbar, data-content-area, data-dialog-content, titles and aria-labels),
// so the same region reads a screen before and after a change of look.

const WHOLE_WINDOW = null;
const SIDE_BAR = ['[data-sidebar-panel]'];
const TOP_DIALOG = [{ last: '[data-dialog-content]' }];

/** Inventory screens: name -> roots for captureInventory (null: the whole window). */
export const SCREENS = Object.freeze({
  'auth-screen': WHOLE_WINDOW,
  'vault-hub-empty': WHOLE_WINDOW,
  'vault-hub-with-recent': WHOLE_WINDOW,
  'vault-hub-with-recent-2': WHOLE_WINDOW,
  'unlock-dialog': TOP_DIALOG,
  'main-empty-vault-welcome': WHOLE_WINDOW,
  'sidebar-empty-vault-just-created': SIDE_BAR,
  'main-sidebar-local-mode': SIDE_BAR,
  'vault-switcher-menu-open': SIDE_BAR,
  'sidebar-search-active': SIDE_BAR,
  'sidebar-favorites-only': SIDE_BAR,
  'sidebar-signed-in': SIDE_BAR,
  'sidebar-sign-out-confirm': SIDE_BAR,
  'sidebar-cached-offline': WHOLE_WINDOW,
  'sidebar-team-vault': SIDE_BAR,
  'sidebar-trial-card': SIDE_BAR,
  'sidebar-trial-strip': SIDE_BAR,
  'web-session-toolbar': [{ around: ['button[title="Back"]', 'button[title="Autofill"]'] }],
  'home-dashboard-full-window': WHOLE_WINDOW,
  'document-view-runbook': ['[data-content-area]'],
  'new-entry-dialog': TOP_DIALOG,
  'new-entry-ssh-form': TOP_DIALOG,
  'edit-entry-rdp-general': TOP_DIALOG,
  'edit-entry-rdp-credentials': TOP_DIALOG,
  'edit-entry-rdp-information': TOP_DIALOG,
  'edit-entry-rdp-display': TOP_DIALOG,
  'edit-entry-rdp-resources': TOP_DIALOG,
  'edit-entry-rdp-security': TOP_DIALOG,
  'new-folder-dialog': TOP_DIALOG,
  'quick-connect-dialog': TOP_DIALOG,
  'confirm-delete-dialog': TOP_DIALOG,
  'sync-panel-recently-deleted': TOP_DIALOG,
  'sync-panel-other-copies': TOP_DIALOG,
  'sync-panel-review-changes': ['[role=dialog][aria-label="Review changes"]'],
  ...Object.fromEntries(['general', 'appearance', 'security', 'sessions-terminal', 'sessions-ssh', 'sessions-rdp', 'sessions-vnc', 'sessions-web', 'ai', 'backup', 'sync', 'mobile', 'team', 'account'].map((t) => [`settings-${t}`, TOP_DIALOG])),
});

/** Settings tabs in the order of the Settings nav: [nav label, screen suffix, reference shots]. */
export const SETTINGS_TABS = Object.freeze([
  ['General', 'general', ['20-settings-01-general']],
  ['Appearance', 'appearance', ['20-settings-02-appearance', '20-settings-02-appearance-part2']],
  ['Security', 'security', ['20-settings-03-security']],
  ['Sessions', 'sessions-terminal', ['20-settings-04-sessions-terminal', '20-settings-04-sessions-terminal-navscrolled']],
  ['SSH', 'sessions-ssh', ['20-settings-05-sessions-ssh']],
  ['RDP', 'sessions-rdp', ['20-settings-06-sessions-rdp', '20-settings-06-sessions-rdp-part2']],
  ['VNC', 'sessions-vnc', ['20-settings-07-sessions-vnc']],
  ['Web', 'sessions-web', ['20-settings-08-sessions-web']],
  ['AI', 'ai', ['20-settings-09-ai', '20-settings-09-ai-part2', '20-settings-09-ai-part3']],
  ['Backup', 'backup', ['20-settings-10-backup']],
  ['Sync', 'sync', ['20-settings-11-sync']],
  ['Mobile', 'mobile', ['20-settings-12-mobile']],
  ['Team', 'team', ['20-settings-13-team']],
  ['Account', 'account', ['20-settings-14-account']],
]);

/** The roots of screen `name`; throws for a name the suite does not know. */
export function screen(name) {
  if (!Object.hasOwn(SCREENS, name)) throw new Error(`Unknown restyle screen "${name}"`);
  return { name, roots: SCREENS[name] };
}
