/**
 * Main-process side of the appearance migration: retired platform themes
 * and native schemes move to the universal schemes and an icon pack, and the retired keys are deleted.
 * The renderer runs the same rules before first paint (src/lib/appearance); tests keep the table and the
 * behavior equal on both sides. Electron code never imports from src/, so the table is repeated here.
 */

export const APPEARANCE_MIGRATION_TABLE = {
  version: 3,
  schemes: ['modern', 'ocean', 'ember', 'forest', 'amethyst', 'rose', 'midnight'],
  iconPacks: ['lucide', 'phosphor', 'hugeicons', 'material', 'fluent', 'tabler'],
  themes: ['dark', 'light', 'system'],
  defaults: {
    color_scheme: 'modern',
    icon_pack: 'phosphor',
    theme: 'system',
  },
  schemesSince: 2,
  packMove: { since: 3, from: 'lucide', to: 'phosphor' },
  legacy: {
    platform_theme: 'default',
    color_scheme: 'ocean',
  },
  packByPlatform: {
    macos: 'phosphor',
    windows: 'fluent',
    ubuntu: 'tabler',
  } as Readonly<Record<string, string>>,
  retiredKeys: ['platform_theme', 'ui_density', 'title_bar_style'],
  retiredSchemes: {
    'macos-blue': 'modern',
    'macos-graphite': 'modern',
    'win-blue': 'modern',
    'win-sun-valley': 'modern',
    'ubuntu-yaru': 'ember',
    'ubuntu-gnome': 'modern',
  } as Readonly<Record<string, string>>,
} as const;

const TABLE = APPEARANCE_MIGRATION_TABLE;

type RetiredKey = (typeof TABLE.retiredKeys)[number];

export interface AppearanceSettings {
  appearance_version: number;
  color_scheme: string;
  icon_pack: string;
  theme: string;
}

type AppearanceChoice = 'color_scheme' | 'icon_pack' | 'theme';

export interface AppearanceMigration {
  values: AppearanceSettings;
  /** True when the stored file differs from what is written for `values` or still holds a retired key. */
  changed: boolean;
}

type RawSettings = Record<string, unknown>;

function isRecord(value: unknown): value is RawSettings {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(object: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function pick(value: unknown, allowed: readonly string[], fallback: string): string {
  return typeof value === 'string' && allowed.includes(value) ? value : fallback;
}

function lookup(map: Readonly<Record<string, string>>, key: string): string | undefined {
  return hasOwn(map, key) ? map[key] : undefined;
}

/** max(the table's version, the stored integer): a higher version was written by a later build and is never lowered. */
function keptVersion(value: unknown): number {
  const stored = Number(value);
  return Number.isInteger(stored) && stored > TABLE.version ? stored : TABLE.version;
}

// An older build run after this one keeps the version and can store a retired scheme again.
function retiredOr(scheme: unknown): unknown {
  return typeof scheme === 'string' ? (lookup(TABLE.retiredSchemes, scheme) ?? scheme) : scheme;
}

/** A stored pack; Lucide from before the version that made Phosphor the default moves with it, once. */
function savedPack(raw: RawSettings): unknown {
  const { since, from, to } = TABLE.packMove;
  return raw.icon_pack === from && Number(raw.appearance_version) < since ? to : raw.icon_pack;
}

/**
 * The choices in the file that a newer build saved and this one does not know. This build shows `values` in their
 * place, and they stay in the file for the newer build until the person picks something else here.
 */
function newerChoices(raw: RawSettings, shown: AppearanceSettings, next: { readonly [K in AppearanceChoice]?: unknown }): Partial<AppearanceSettings> {
  if (keptVersion(raw.appearance_version) === TABLE.version) return {};
  const known: Record<AppearanceChoice, readonly string[]> = {
    color_scheme: [...TABLE.schemes, ...Object.keys(TABLE.retiredSchemes)],
    icon_pack: TABLE.iconPacks,
    theme: TABLE.themes,
  };
  const kept = (Object.keys(known) as AppearanceChoice[]).filter((key) => {
    const stored = raw[key];
    return typeof stored === 'string' && !known[key].includes(stored) && next[key] === shown[key];
  });
  return Object.fromEntries(kept.map((key) => [key, raw[key]]));
}

/** `settings` as they are written over the file `input` was read from. */
export function withNewerChoicesKept<T extends object>(input: unknown, settings: T): T {
  return isRecord(input) ? { ...settings, ...newerChoices(input, migrateAppearance(input).values, settings) } : settings;
}

/** Runs on the parsed settings file before defaults are spread over it, so every rule sees raw values. */
export function migrateAppearance(input: unknown): AppearanceMigration {
  const raw = isRecord(input) ? input : {};
  const d = TABLE.defaults;

  let color_scheme: string;
  let icon_pack: string;
  if (Number(raw.appearance_version) >= TABLE.schemesSince) {
    color_scheme = pick(retiredOr(raw.color_scheme), TABLE.schemes, d.color_scheme);
    icon_pack = pick(savedPack(raw), TABLE.iconPacks, d.icon_pack);
  } else {
    const platform = typeof raw.platform_theme === 'string' ? raw.platform_theme : TABLE.legacy.platform_theme;
    const scheme = typeof raw.color_scheme === 'string' ? raw.color_scheme : TABLE.legacy.color_scheme;
    const untouchedDefault = platform === TABLE.legacy.platform_theme && scheme === TABLE.legacy.color_scheme;
    color_scheme = pick(lookup(TABLE.retiredSchemes, scheme) ?? (untouchedDefault ? d.color_scheme : scheme), TABLE.schemes, d.color_scheme);
    icon_pack = pick(raw.icon_pack, TABLE.iconPacks, lookup(TABLE.packByPlatform, platform) ?? d.icon_pack);
  }

  const values: AppearanceSettings = {
    appearance_version: keptVersion(raw.appearance_version),
    color_scheme,
    icon_pack,
    theme: pick(raw.theme, TABLE.themes, d.theme),
  };
  const saved: AppearanceSettings = { ...values, ...newerChoices(raw, values, values) };
  const changed =
    TABLE.retiredKeys.some((key) => hasOwn(raw, key)) ||
    (Object.keys(saved) as Array<keyof AppearanceSettings>).some((key) => raw[key] !== saved[key]);
  return { values, changed };
}

/** Returns a copy of `settings` with the migrated keys set and every retired key removed. */
export function applyAppearanceMigration<T extends object>(settings: T, values: AppearanceSettings): Omit<T, RetiredKey> & AppearanceSettings {
  const rest: Record<string, unknown> = { ...(settings as Record<string, unknown>) };
  for (const key of TABLE.retiredKeys) delete rest[key];
  return { ...rest, ...values } as Omit<T, RetiredKey> & AppearanceSettings;
}
