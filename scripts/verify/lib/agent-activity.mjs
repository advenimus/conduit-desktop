// The agent activity log: what the app recorded (through the same IPC the Settings screen uses),
// what Settings > Agent activity shows, and what its files on disk hold.

import fs from 'node:fs';
import path from 'node:path';
import { invoke } from './ui.mjs';
import { cancelSettings, openSettings } from './settings-flows.mjs';
import { withTimeout } from './ui.mjs';

const ACTIVITY_DIR = 'agent-activity';

/** One page of the log, newest first: {status, skipped, page: {items, total, hiddenLocked, vaults, agents}}. */
export function agentActivity(device, filter = {}) {
  return invoke(device, 'agent_activity_list', { limit: 100, ...filter });
}

/** Settings > Agent activity: the text of each row as shown, newest first. Closes Settings again. */
export async function agentActivityRows(device) {
  await openSettings(device, 'ai/activity');
  const rows = await withTimeout(
    device.page.evaluate(() => [...document.querySelectorAll('[data-cv-agent-activity] [data-cv-activity-row]')].map((r) => r.innerText)),
    10_000,
    `${device.name}: read Agent activity rows`,
  );
  await cancelSettings(device);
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
