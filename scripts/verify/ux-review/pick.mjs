// Review helper: crops and compresses the chosen screenshots into the findings folder.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const SRC = '.verify/ux-review';
const OUT = 'docs/wayfinder/headless-agent/build/findings/ux-review';
const DIALOG = { left: 336, top: 145, width: 768, height: 610 };
const FULL = null;

// [output name, source, crop]
const PICKS = [
  ['shell-s01-hub-notice.png', 'shell/dark/normal-18-external-agents-notice.png', FULL],
  ['shell-s01-hub-settings-nothing.png', 'shell/dark/normal-20-hub-settings-via-event.png', FULL],
  ['shell-s01-settings-pops-later.png', 'shell/dark/normal-21-settings-popped-after-vault-open.png', FULL],
  ['shell-s02-whats-new-old-notes.png', 'shell/dark/normal-22-whats-new.png', FULL],
  ['shell-s03-free-remotes.png', 'free/dark/normal-02-free-remotes.png', DIALOG],
  ['shell-s03-free-pair-dead-end.png', 'free/dark/normal-03-free-pair-dialog.png', { left: 336, top: 145, width: 768, height: 450 }],
  ['shell-s03-free-backup.png', 'free/dark/normal-05-free-backup.png', DIALOG],
  ['shell-s04-signout-panel.png', 'signout/dark/normal-02-signout-confirm-settings.png', FULL],
  ['shell-s05-trust-dialog.png', 'local/dark/normal-06-trust-dialog-personal.png', FULL],
  ['shell-s06-before-ai-panel.png', 'shell/dark/normal-14-main-first-vault.png', FULL],
  ['shell-s06-ai-panel-reflow.png', 'shell/dark/normal-16-engine-picker-or-chat.png', FULL],
  ['shell-s07-sched-dialog-open.png', 'sched/dark/normal-03-sched-dialog-filled.png', FULL],
  ['shell-s07-sched-dialog-gone.png', 'sched/dark/small-04-sched-dialog-after-resize.png', FULL],
  ['shell-s08-scheduled-empty.png', 'shell/dark/normal-17-scheduled-open.png', { left: 0, top: 0, width: 272, height: 900 }],
  ['shell-s09-tabs-1440.png', 'shell/dark/normal-01-main.png', { left: 270, top: 0, width: 890, height: 120 }],
  ['shell-s09-tabs-hidden-panes.png', 'shell/dark/normal-03-both-hidden.png', { left: 0, top: 0, width: 730, height: 120 }],
  ['shell-s10-ai-top.png', 'settings/dark/normal-13-ai-agent.png', DIALOG],
  ['shell-s10-ai-scroll1.png', 'settings/dark/normal-14-ai-agent-scroll1.png', DIALOG],
  ['shell-s10-wide-dialog.png', 'settings/dark/wide-33-ai-agent.png', FULL],
  ['shell-s11-backup-heading.png', 'settings/dark/normal-18-backup.png', DIALOG],
  ['shell-s11-account-heading.png', 'settings/dark/normal-23-account.png', DIALOG],
  ['shell-s11-web-checkboxes.png', 'settings/dark/normal-12-sessions-web.png', DIALOG],
  ['shell-s12-pair-qr.png', 'pair/dark/normal-02-qr.png', { left: 440, top: 230, width: 560, height: 440 }],
  ['shell-s12-pair-compare.png', 'pair/dark/normal-04-compare-code.png', { left: 440, top: 310, width: 560, height: 280 }],
  ['shell-s13-onboarding-ai-step.png', 'shell/dark/normal-09-onboarding-6.png', FULL],
  ['shell-s14-toasts-dark.png', 'shell/dark/normal-13-toasts.png', { left: 1000, top: 560, width: 440, height: 340 }],
  ['shell-s14-toasts-light.png', 'shell/light/normal-13-toasts.png', { left: 1000, top: 560, width: 440, height: 340 }],
  ['shell-s16-providers.png', 'settings/dark/normal-15-ai-agent-scroll2.png', DIALOG],
  ['shell-s17-team-admin.png', 'team/dark/normal-01-team-admin.png', DIALOG],
  ['shell-s17-identity-key-error.png', 'team/dark/normal-05-team-vault-member.png', { left: 440, top: 180, width: 560, height: 300 }],
  ['shell-s19-agent-activity.png', 'settings/dark/normal-17-ai-activity.png', DIALOG],
  ['shell-s20-hidden-panes-small.png', 'shell/dark/small-07-both-hidden.png', { left: 0, top: 0, width: 1024, height: 120 }],
  ['shell-s22-terminal-font.png', 'settings/dark/normal-06-sessions-terminal.png', DIALOG],
  ['shell-layout-normal.png', 'shell/dark/normal-01-main.png', FULL],
  ['shell-layout-small.png', 'shell/dark/small-05-main.png', FULL],
  ['shell-layout-wide.png', 'shell/dark/wide-09-main.png', FULL],
  ['shell-light-main.png', 'shell/light/normal-01-main.png', FULL],
  ['shell-light-ai-panel.png', 'shell/light/normal-15-ai-panel-open.png', FULL],
];

fs.mkdirSync(OUT, { recursive: true });
for (const [name, src, crop] of PICKS) {
  const file = path.join(SRC, src);
  if (!fs.existsSync(file)) { console.log('MISSING', src); continue; }
  let img = sharp(file);
  if (crop) img = img.extract(crop);
  await img.png({ palette: true, quality: 85, compressionLevel: 9 }).toFile(path.join(OUT, name));
}
console.log(fs.readdirSync(OUT).filter((f) => f.startsWith('shell-')).length, 'files');
