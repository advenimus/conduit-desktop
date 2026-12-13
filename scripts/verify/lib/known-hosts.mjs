// Marks a harness SSH server as trusted on a device, as "Always trust" would, so a scenario connects
// without the trust question. The app reads this file on every check.

import fs from 'node:fs';
import path from 'node:path';

/** Adds {protocol host:port → fingerprint} to the device's known-hosts.json. */
export function trustServer(device, { protocol = 'ssh', host = '127.0.0.1', port, fingerprint, description }) {
  const file = path.join(device.dataDir, 'known-hosts.json');
  let hosts = {};
  try {
    hosts = JSON.parse(fs.readFileSync(file, 'utf8')).hosts ?? {};
  } catch {
    // No file yet.
  }
  hosts[`${protocol} ${host.toLowerCase()}:${port}`] = { fingerprint, description, trustedAt: new Date().toISOString() };
  fs.mkdirSync(device.dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 1, hosts }, null, 2), { mode: 0o600 });
}
