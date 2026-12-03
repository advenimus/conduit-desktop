// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import jsqr from 'jsqr';
import { describe, expect, it } from 'vitest';
import { hostIdIn } from '../host-id.js';
import { qrMatrix, qrSvg } from '../qr-picture.js';
import { HostPairing } from '../host-pairing.js';

// jsqr ships CommonJS with an ES default export; under Node16 resolution the function sits on `default`.
const jsQR = ((jsqr as unknown as { default?: typeof jsqr }).default ?? jsqr) as unknown as (data: Uint8ClampedArray, w: number, h: number) => { data: string } | null;

/** Draws the module matrix as pixels, as a phone camera would see the picture, and reads it back. */
function scan(matrix: boolean[][]): string | null {
  const scale = 4;
  const size = matrix.length * scale;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  matrix.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (!dark) return;
      for (let dy = 0; dy < scale; dy++)
        for (let dx = 0; dx < scale; dx++) pixels.fill(0, ((y * scale + dy) * size + x * scale + dx) * 4, ((y * scale + dy) * size + x * scale + dx) * 4 + 3);
    }),
  );
  return jsQR(pixels, size, size)?.data ?? null;
}

describe('the QR code the host shows', () => {
  it('reads back as exactly the pairing offer', () => {
    const pairing = new HostPairing({
      pairingId: '6f1c2b8a-3d4e-4f50-9a61-7b8c9d0e1f20',
      hostId: '0b9e4c52-6f0a-4f43-9d55-1e0c5a0f7c11',
      hostName: 'Mac',
      expiresAt: Date.now() + 300_000,
      now: Date.now,
    });
    expect(scan(qrMatrix(pairing.qr))).toBe(pairing.qr);
  });

  it('is a self-contained SVG picture with dark modules on white', () => {
    const svg = qrSvg('conduit-pair-v1:test');
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).not.toMatch(/<script|href=|onload/i);
  });
});

describe("this computer's host id", () => {
  it('is made once and kept', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-host-'));
    try {
      const first = hostIdIn(dir);
      expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(hostIdIn(dir)).toBe(first);
      fs.writeFileSync(path.join(dir, 'host.json'), '{"host_id":"bad"}');
      const fresh = hostIdIn(dir);
      expect(fresh).not.toBe(first);
      expect(hostIdIn(dir)).toBe(fresh);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
