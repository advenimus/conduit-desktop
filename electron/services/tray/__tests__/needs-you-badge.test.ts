import { describe, expect, it, vi } from 'vitest';
import { badgeBitmap, badgeText, needsYouBadge, type BadgeTarget } from '../needs-you-badge.js';

function target(): BadgeTarget & { dock: ReturnType<typeof vi.fn>; launcher: ReturnType<typeof vi.fn>; overlay: ReturnType<typeof vi.fn> } {
  const dock = vi.fn();
  const launcher = vi.fn();
  const overlay = vi.fn();
  return { dock, launcher, overlay, setDockText: dock, setLauncherCount: launcher, setTaskbarOverlay: overlay };
}

describe('the text of the needs you badge', () => {
  it('is empty when nothing waits', () => {
    expect(badgeText(0)).toBe('');
    expect(badgeText(-2)).toBe('');
    expect(badgeText(Number.NaN)).toBe('');
  });

  it('is the number up to nine and 9+ above', () => {
    expect(badgeText(1)).toBe('1');
    expect(badgeText(9)).toBe('9');
    expect(badgeText(10)).toBe('9+');
    expect(badgeText(250)).toBe('9+');
  });
});

describe('the taskbar overlay', () => {
  const alphaAt = (b: ReturnType<typeof badgeBitmap>, x: number, y: number) => b.data[(y * b.width + x) * 4 + 3];
  const pixel = (b: ReturnType<typeof badgeBitmap>, x: number, y: number) => [...b.data.subarray((y * b.width + x) * 4, (y * b.width + x) * 4 + 3)];

  it('is a disc: filled in the middle, clear in the corners', () => {
    const bitmap = badgeBitmap('');
    expect(alphaAt(bitmap, 16, 16)).toBe(0xff);
    expect(alphaAt(bitmap, 0, 0)).toBe(0);
    expect(alphaAt(bitmap, 31, 31)).toBe(0);
  });

  it('draws the digits in white on the red disc', () => {
    const plain = badgeBitmap('');
    const withDigit = badgeBitmap('8');
    expect(pixel(plain, 16, 16)).toEqual([0x2d, 0x2d, 0xdc]);
    const white = [...Array(32 * 32).keys()].filter((i) => pixel(withDigit, i % 32, Math.floor(i / 32)).every((c) => c === 0xff));
    expect(white.length).toBeGreaterThan(40);
  });

  it('differs between counts', () => {
    expect(badgeBitmap('1').data.equals(badgeBitmap('2').data)).toBe(false);
    expect(badgeBitmap('9+').data.equals(badgeBitmap('9').data)).toBe(false);
  });
});

describe('showing the count', () => {
  it('sets the Dock text on macOS and clears it at zero', () => {
    const t = target();
    const badge = needsYouBadge('darwin', t);
    badge.show(3);
    badge.show(0);
    expect(t.dock.mock.calls).toEqual([['3'], ['']]);
    expect(t.overlay).not.toHaveBeenCalled();
  });

  it('sets the taskbar overlay with a description on Windows and clears it at zero', () => {
    const t = target();
    const badge = needsYouBadge('win32', t);
    badge.show(2);
    expect(t.overlay.mock.calls[0][0].description).toBe('2 waiting for you');
    badge.show(0);
    expect(t.overlay.mock.calls[1][0]).toBeNull();
  });

  it('sets the launcher count on Linux', () => {
    const t = target();
    const badge = needsYouBadge('linux', t);
    badge.show(4);
    badge.show(0);
    expect(t.launcher.mock.calls).toEqual([[4], [0]]);
  });

  it('draws the last count again for a new window', () => {
    const t = target();
    const badge = needsYouBadge('darwin', t);
    badge.show(5);
    badge.reapply();
    expect(t.dock.mock.calls).toEqual([['5'], ['5']]);
  });
});
