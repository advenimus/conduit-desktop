// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatRdpConnectError } from '../../services/rdp/connect-error.js';

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/rdp/engines/factory.js', () => ({ ensureFreeRdpReady: async () => undefined }));

const { openRdpSession } = await import('../open-session.js');
const { SessionRegistry, MANUAL } = await import('../../services/session-record.js');

let mcpConnections: InstanceType<typeof SessionRegistry>;
beforeEach(() => {
  mcpConnections = new SessionRegistry();
});

function open(connect: () => Promise<void>) {
  const state = { mcpConnections, rdpManager: { create: () => ({ connect, getDimensions: () => ({ width: 800, height: 600 }) }) } };
  const opts = { config: { host: 'pc01', port: 3389 }, name: 'PC', origin: { vault: null, entryId: null, openedBy: MANUAL }, checkIdentity: async () => ({ trusted: true }) };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- only the parts this path uses
  return openRdpSession(state as any, opts as any);
}

describe('opening an RDP session for an agent', () => {
  it.each([{ notTrusted: true as const }, { code: 0x00020008, phase: 'gateway' as const }])('says why it failed, without the marker meant for the window (%o)', async (marker) => {
    const message = 'The certificate of pc01:3389 is not the one trusted on this device, so Conduit did not connect.';
    const failed = open(async () => {
      throw new Error(formatRdpConnectError({ message, ...marker }));
    });

    await expect(failed).rejects.toThrow(new Error(message));
    expect(mcpConnections.size).toBe(0);
  });
});
