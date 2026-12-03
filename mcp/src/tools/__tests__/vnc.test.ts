// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { ConduitClient } from '../../ipc-client.js';
import { invalidateVncScale, vncClick, vncScreenshot } from '../vnc.js';

function makeClient(overrides: Partial<Record<keyof ConduitClient, unknown>>): ConduitClient {
  return overrides as unknown as ConduitClient;
}

describe('vnc_screenshot and the coordinates that follow it', () => {
  it('reports the size of the image the app sent and scales clicks from it', async () => {
    invalidateVncScale('v1');
    const vncClickCall = vi.fn(async () => undefined);
    const client = makeClient({
      vncScreenshot: vi.fn(async () => ({ image: 'AAAA', imageWidth: 1024, imageHeight: 576, nativeWidth: 1920, nativeHeight: 1080 })),
      vncClick: vncClickCall,
    });

    const shot = await vncScreenshot(client, { connection_id: 'v1' });
    expect(shot).toMatchObject({ width: 1024, height: 576, native_width: 1920, native_height: 1080 });

    await vncClick(client, { connection_id: 'v1', x: 512, y: 288 });
    expect(vncClickCall).toHaveBeenCalledWith('v1', 960, 540, 'left', false);
  });

  it('a full-size image leaves coordinates as they are', async () => {
    invalidateVncScale('v2');
    const vncClickCall = vi.fn(async () => undefined);
    const client = makeClient({
      vncScreenshot: vi.fn(async () => ({ image: 'AAAA', imageWidth: 800, imageHeight: 600, nativeWidth: 800, nativeHeight: 600 })),
      vncClick: vncClickCall,
    });

    await vncScreenshot(client, { connection_id: 'v2', max_width: 0 });
    await vncClick(client, { connection_id: 'v2', x: 10, y: 20 });
    expect(vncClickCall).toHaveBeenCalledWith('v2', 10, 20, 'left', false);
  });

  it('an older app that sends the image at full size is read at full size', async () => {
    invalidateVncScale('v3');
    const vncClickCall = vi.fn(async () => undefined);
    const client = makeClient({
      vncScreenshot: vi.fn(async () => ({ image: 'AAAA', nativeWidth: 1920, nativeHeight: 1080 })),
      vncClick: vncClickCall,
    });

    expect(await vncScreenshot(client, { connection_id: 'v3' })).toMatchObject({ width: 1920, height: 1080 });
    await vncClick(client, { connection_id: 'v3', x: 100, y: 50 });
    expect(vncClickCall).toHaveBeenCalledWith('v3', 100, 50, 'left', false);
  });
});
