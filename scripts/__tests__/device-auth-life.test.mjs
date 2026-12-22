// @vitest-environment node
import { expect, it } from 'vitest';
import { World, u } from '../../appwrite/tests/unit/harness.ts';
import { ins } from '../../appwrite/tests/unit/requests.ts';
import { DEVICE_AUTH_LIFE_MS } from '../../electron/services/vault/device-auth-requests.ts';

it("a new device's request runs out on the server when it does in the app", async () => {
  const w = await World.create();
  await w.mkUser('ann', 'team');
  await w.ok('ann', ins('device_auth_requests', { id: u('ask'), user_id: u('ann'), requesting_device_id: 'd', requesting_device_name: 'n', requesting_public_key_b64: 'pk' }));
  const row = await w.row('device_auth_requests', { id: u('ask') });
  expect(Date.parse(row.expires_at) - Date.parse(row.created_at)).toBe(DEVICE_AUTH_LIFE_MS);
});
