/**
 * The native window background per color scheme and mode (docs/VISUAL_REDESIGN.md 7.2): the resolved
 * --c-shell of each scheme, so a window resized over the UI never flashes another color. These are the
 * `shell` values of src/lib/appearance/shell-colors.json, repeated because Electron code never imports
 * from src/; scripts/__tests__/appearance-palette-parity.test.ts keeps the two equal.
 */

export type PaletteMode = 'dark' | 'light';

export const SHELL_PALETTE = {
  modern: { dark: '#070707', light: '#FBFBFB' },
  ocean: { dark: '#070707', light: '#FBFBFB' },
  ember: { dark: '#070707', light: '#FBFBFB' },
  forest: { dark: '#070707', light: '#FBFBFB' },
  amethyst: { dark: '#070707', light: '#FBFBFB' },
  rose: { dark: '#070707', light: '#FBFBFB' },
  midnight: { dark: '#000000', light: '#FBFBFB' },
} as const satisfies Readonly<Record<string, Readonly<Record<PaletteMode, string>>>>;

export type PaletteScheme = keyof typeof SHELL_PALETTE;

const FALLBACK_SCHEME: PaletteScheme = 'modern';

export interface WindowBackgroundSettings {
  color_scheme?: unknown;
  theme?: unknown;
}

function isPaletteScheme(value: unknown): value is PaletteScheme {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SHELL_PALETTE, value);
}

export function paletteMode(theme: unknown, prefersDark: boolean): PaletteMode {
  if (theme === 'dark' || theme === 'light') return theme;
  return prefersDark ? 'dark' : 'light';
}

/** The background for the saved scheme and mode; an unknown scheme falls back to the default, `system` follows the OS. */
export function windowBackground(settings: WindowBackgroundSettings | null | undefined, prefersDark: boolean): string {
  const stored = settings?.color_scheme;
  const scheme = isPaletteScheme(stored) ? stored : FALLBACK_SCHEME;
  return SHELL_PALETTE[scheme][paletteMode(settings?.theme, prefersDark)];
}
