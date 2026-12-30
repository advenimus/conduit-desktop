/**
 * Color scheme metadata for the settings UI. The CSS lives in tokens/schemes.css; the preview
 * colors are the resolved tokens, which tokens/__tests__/tokens-cascade.test.ts checks.
 */

export type SchemeId = "modern" | "ocean" | "ember" | "forest" | "amethyst" | "rose" | "midnight";

export interface SchemePreview {
  shell: string;
  editor: string;
  sidebar: string;
  accent: string;
}

export interface ColorScheme {
  id: SchemeId;
  label: string;
  preview: {
    dark: SchemePreview;
    light: SchemePreview;
  };
}

export const COLOR_SCHEMES: ReadonlyArray<ColorScheme> = [
  {
    id: "modern",
    label: "Conduit",
    preview: {
      dark: { shell: "#070707", editor: "#121212", sidebar: "#070707", accent: "#3B86FF" },
      light: { shell: "#FBFBFB", editor: "#FFFFFF", sidebar: "#FBFBFB", accent: "#2476FB" },
    },
  },
  {
    id: "ocean",
    label: "Ocean",
    preview: {
      dark: { shell: "#070707", editor: "#121212", sidebar: "#070707", accent: "#0ea5e9" },
      light: { shell: "#FBFBFB", editor: "#FFFFFF", sidebar: "#FBFBFB", accent: "#0284c7" },
    },
  },
  {
    id: "ember",
    label: "Ember",
    preview: {
      dark: { shell: "#070707", editor: "#121212", sidebar: "#070707", accent: "#f97316" },
      light: { shell: "#FBFBFB", editor: "#FFFFFF", sidebar: "#FBFBFB", accent: "#ea580c" },
    },
  },
  {
    id: "forest",
    label: "Forest",
    preview: {
      dark: { shell: "#070707", editor: "#121212", sidebar: "#070707", accent: "#10b981" },
      light: { shell: "#FBFBFB", editor: "#FFFFFF", sidebar: "#FBFBFB", accent: "#059669" },
    },
  },
  {
    id: "amethyst",
    label: "Amethyst",
    preview: {
      dark: { shell: "#070707", editor: "#121212", sidebar: "#070707", accent: "#8b5cf6" },
      light: { shell: "#FBFBFB", editor: "#FFFFFF", sidebar: "#FBFBFB", accent: "#7c3aed" },
    },
  },
  {
    id: "rose",
    label: "Rose",
    preview: {
      dark: { shell: "#070707", editor: "#121212", sidebar: "#070707", accent: "#f43f5e" },
      light: { shell: "#FBFBFB", editor: "#FFFFFF", sidebar: "#FBFBFB", accent: "#e11d48" },
    },
  },
  {
    id: "midnight",
    label: "Midnight",
    preview: {
      dark: { shell: "#000000", editor: "#000000", sidebar: "#000000", accent: "#06b6d4" },
      light: { shell: "#FBFBFB", editor: "#FFFFFF", sidebar: "#FBFBFB", accent: "#0891b2" },
    },
  },
];

export const DEFAULT_SCHEME: SchemeId = "modern";

const SCHEME_IDS: ReadonlySet<string> = new Set(COLOR_SCHEMES.map((scheme) => scheme.id));

export function isSchemeId(value: unknown): value is SchemeId {
  return typeof value === "string" && SCHEME_IDS.has(value);
}
