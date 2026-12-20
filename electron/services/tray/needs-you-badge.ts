// The count of questions waiting on the user, shown where the system keeps app badges: the Dock icon
// on macOS, the taskbar button on Windows and the launcher count on Linux. The count is also the text
// of the badge, so it stays readable when the window is hidden.

const MAX_SHOWN = 9;
const SIZE = 32;
const GLYPH_SCALE = 3;
const GLYPH_WIDTH = 3;
const GLYPH_HEIGHT = 5;
const GLYPH_GAP = 1;

const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '001', '001'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  '+': ['000', '010', '111', '010', '000'],
};

const RED = [0x2d, 0x2d, 0xdc] as const;
const WHITE = [0xff, 0xff, 0xff] as const;

/** The text of the badge: nothing for no questions, the number up to nine, then "9+". */
export function badgeText(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  return count > MAX_SHOWN ? `${MAX_SHOWN}+` : String(Math.floor(count));
}

export interface BadgeBitmap {
  readonly width: number;
  readonly height: number;
  /** BGRA, one byte per channel, row by row from the top; a pixel is opaque or clear. */
  readonly data: Buffer;
}

function put(data: Buffer, x: number, y: number, [b, g, r]: readonly [number, number, number] | readonly number[]): void {
  const at = (y * SIZE + x) * 4;
  data[at] = b;
  data[at + 1] = g;
  data[at + 2] = r;
  data[at + 3] = 0xff;
}

/** A red disc with the count in white: the overlay Windows draws over the taskbar button. */
export function badgeBitmap(text: string): BadgeBitmap {
  const data = Buffer.alloc(SIZE * SIZE * 4);
  const centre = (SIZE - 1) / 2;
  const radius = SIZE / 2 - 0.5;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (Math.hypot(x - centre, y - centre) <= radius) put(data, x, y, RED);
    }
  }
  const glyphs = [...text].map((c) => GLYPHS[c]).filter((g): g is readonly string[] => g !== undefined);
  const width = glyphs.length * GLYPH_WIDTH * GLYPH_SCALE + Math.max(glyphs.length - 1, 0) * GLYPH_GAP * GLYPH_SCALE;
  const left = Math.round((SIZE - width) / 2);
  const top = Math.round((SIZE - GLYPH_HEIGHT * GLYPH_SCALE) / 2);
  glyphs.forEach((rows, index) => {
    const x0 = left + index * (GLYPH_WIDTH + GLYPH_GAP) * GLYPH_SCALE;
    rows.forEach((row, ry) => {
      [...row].forEach((on, rx) => {
        if (on !== '1') return;
        for (let dy = 0; dy < GLYPH_SCALE; dy++) {
          for (let dx = 0; dx < GLYPH_SCALE; dx++) put(data, x0 + rx * GLYPH_SCALE + dx, top + ry * GLYPH_SCALE + dy, WHITE);
        }
      });
    });
  });
  return { width: SIZE, height: SIZE, data };
}

/** What the system offers for a badge; the real one is built from Electron in ipc/tray.ts. */
export interface BadgeTarget {
  /** macOS Dock icon text; '' clears it. */
  setDockText(text: string): void;
  /** Linux launcher count; 0 clears it. */
  setLauncherCount(count: number): void;
  /** Windows taskbar overlay; null clears it. */
  setTaskbarOverlay(overlay: { bitmap: BadgeBitmap; description: string } | null): void;
}

export interface NeedsYouBadge {
  show(count: number): void;
  /** Draws the last count again, for a window that was created since. */
  reapply(): void;
}

export function needsYouBadge(platform: NodeJS.Platform, target: BadgeTarget): NeedsYouBadge {
  let last = 0;
  const apply = (count: number): void => {
    const text = badgeText(count);
    if (platform === 'darwin') target.setDockText(text);
    else if (platform === 'win32') {
      target.setTaskbarOverlay(text === '' ? null : { bitmap: badgeBitmap(text), description: `${count} waiting for you` });
    } else target.setLauncherCount(Math.max(0, Math.floor(count)));
  };
  return {
    show(count) {
      last = count;
      apply(count);
    },
    reapply: () => apply(last),
  };
}
