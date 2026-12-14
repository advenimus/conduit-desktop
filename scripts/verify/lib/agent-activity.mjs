// The agent activity log: what the app recorded (through the same IPC the Agent activity view uses),
// what the view shows (opened from Tools > Agent Activity), and what its files on disk hold.

import fs from 'node:fs';
import path from 'node:path';
import { invoke, mainEval, withTimeout } from './ui.mjs';

const ACTIVITY_DIR = 'agent-activity';

/** One page of the log, newest first: {status, skipped, page: {items, total, hiddenLocked, vaults, agents}}. */
export function agentActivity(device, filter = {}) {
  return invoke(device, 'agent_activity_list', { limit: 100, ...filter });
}

/** Clicks an item of the application menu, as the user would. */
function clickMenu(device, menu, label) {
  return mainEval(device, ({ Menu }, [m, l]) => {
    const item = Menu.getApplicationMenu()?.items.find((i) => i.label === m)?.submenu?.items.find((i) => i.label === l);
    if (!item) throw new Error(`${m} > ${l} is not in the menu`);
    item.click();
  }, [menu, label], { label: `click ${menu} > ${label}` });
}

/** Tools > Agent Activity: the text of each row as shown, newest first. Closes the view again. */
export async function agentActivityRows(device) {
  await clickMenu(device, 'Tools', 'Agent Activity');
  const rows = await withTimeout(
    device.page.waitForFunction(() => {
      const view = document.querySelector('[data-cv-agent-activity]');
      if (!view || view.querySelector('[data-cv-activity-count]') === null) return null;
      return [...view.querySelectorAll('[data-cv-activity-row]')].map((r) => r.innerText);
    }).then((handle) => handle.jsonValue()),
    10_000,
    `${device.name}: read Agent activity rows`,
  );
  await clickMenu(device, 'File', 'Close Tab');
  return rows;
}

/** Whether any file of the log on disk holds `text` as is. */
export function activityFilesHold(device, text) {
  const dir = path.join(device.dataDir, ACTIVITY_DIR);
  if (!fs.existsSync(dir)) return false;
  return fs.readdirSync(dir).some((f) => fs.readFileSync(path.join(dir, f), 'utf8').includes(text));
}

/** Whether the log has files on disk at all (it is saved, not kept in memory only). */
export function activitySavedOnDisk(device) {
  return fs.existsSync(path.join(device.dataDir, ACTIVITY_DIR, 'agent-activity.log'));
}
