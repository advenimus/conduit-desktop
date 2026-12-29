// The token contract: every one resolves to a color in every scheme and mode, and what meets what keeps its contrast.
import { TokenResolver, cascade, composite, contrast, type Rgba, type TokenRule } from "./cssTokens";

export const SCHEME_IDS = ["modern", "ocean", "ember", "forest", "amethyst", "rose", "midnight"] as const;
export const MODES = ["dark", "light"] as const;

const ACCENT_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];

export const COLOR_TOKENS: readonly string[] = [
  // The design's own names
  "canvas", "tray", "sheet", "overlay", "well", "selected", "raised", "hover",
  "ink", "ink-secondary", "ink-muted", "ink-disabled", "hairline", "line", "line-strong", "sheet-line", "overlay-line", "edge", "edge-selected",
  "live", "waiting", "waiting-line",
  // 2.2.2
  ...ACCENT_STEPS.map((step) => `accent-${step}`),
  // 2.2.3
  "shell", "editor", "editor-group-border", "toolbar-hover", "toolbar-active",
  "tab-fg", "tab-fg-active", "tab-fg-hover", "tab-active-bg", "tab-hover-bg", "tab-underline",
  "input-bg", "input-fg", "input-placeholder",
  "checkbox-bg", "checkbox-border", "checkbox-fg",
  "btn-primary-bg", "btn-primary-hover", "btn-primary-fg", "btn-primary-edge", "checked-edge", "btn-danger-edge", "btn-shade-top", "btn-shade-bottom",
  "btn-secondary-bg", "btn-secondary-fg", "btn-secondary-hover", "btn-secondary-border",
  "btn-danger-bg", "btn-danger-hover",
  "accent", "accent-text", "accent-text-hover", "focus",
  "menu-hover-bg", "progress",
  "scrollbar-thumb", "scrollbar-thumb-hover", "scrollbar-thumb-active",
  "drop-bg", "menu-danger-hover-bg", "indent-guide", "scrim", "scrim-sidebar",
  // 2.2.4
  "danger", "warning", "success", "info",
  "danger-bg", "danger-border", "danger-pressed", "info-bg", "info-border", "success-bg", "success-border",
  "state-connected", "state-connecting", "state-error", "favorite",
  "entry-ssh", "entry-rdp", "entry-vnc", "entry-web", "entry-credential", "entry-sshkey", "entry-document", "entry-command", "entry-folder",
  "team-bg", "team-border", "team-border-strong",
].map((name) => `--c-${name}`);

/** Sizes from the design: plain tokens on :root with one value each (no density variants, D-7). */
export const LAYOUT_TOKENS: Readonly<Record<string, string>> = {
  "--c-text-display": "28px",
  "--c-text-display-lh": "36px",
  "--c-text-page": "24px",
  "--c-text-page-lh": "30px",
  "--c-text-title": "22px",
  "--c-text-title-lh": "28px",
  "--c-text-dialog": "15px",
  "--c-text-dialog-lh": "20px",
  "--c-text-heading": "14px",
  "--c-text-heading-lh": "20px",
  "--c-text-body": "13px",
  "--c-text-body-lh": "20px",
  "--c-text-meta": "12px",
  "--c-text-meta-lh": "16px",
  "--c-text-picture": "8.6px",
  "--c-text-picture-lh": "12px",
  "--c-weight-regular": "400",
  "--c-weight-medium": "500",
  "--c-weight-strong": "600",
  "--c-radius-sm": "6px",
  "--c-radius-chip": "7px",
  "--c-radius-md": "8px",
  "--c-radius-lg": "10px",
  "--c-radius-tray": "11px",
  "--c-radius-dialog": "14px",
  "--c-control-h-sm": "26px",
  "--c-control-h": "32px",
  "--c-control-h-lg": "36px",
  "--c-row-h": "30px",
  "--c-row-h-lg": "38px",
  "--c-row-h-2line": "44px",
  "--c-toolbar-btn": "28px",
  "--c-chip": "22px",
  "--c-chip-lg": "24px",
  "--c-tabstrip-h": "46px",
  "--c-tab-h": "28px",
  "--c-tab-min-w": "136px",
  "--c-banner-h": "36px",
  "--c-part-title-h": "36px",
  "--c-content-w": "720px",
  "--c-page-w": "980px",
  "--c-dialog-tabbed-h": "min(560px, 70vh)",
};

/** Motion from the design; each one drops to 0 with reduced motion. */
export const MOTION_TOKENS: Readonly<Record<string, string>> = {
  "--c-motion-fast": "100ms",
  "--c-motion-close": "120ms",
  "--c-motion-open": "180ms",
  "--c-motion-slide": "200ms",
  "--c-motion-step": "35ms",
};

/** Tokens that only served the cloned layout or that design system v2 removed; none may be defined anywhere. */
export const REMOVED_TOKENS: readonly string[] = [
  "activity-active-bg", "activity-hover-bg", "activity-fg", "activity-fg-hover", "activity-fg-active",
  "titlebar-fg", "statusbar-fg", "statusbar-hover", "statusbar-hover-fg", "statusbar-active",
  "cc-bg", "cc-fg", "cc-border", "cc-hover-bg", "cc-hover-border", "sash-grip",
  "titlebar-h", "traffic-reserve", "wco-reserve-start", "wco-reserve-end", "cc-h", "cc-w", "cc-max-w",
  "statusbar-h", "activity-item", "activity-pill", "zoom",
  "gap", "outer", "card-radius", "card-border-w", "activitybar-lane", "activitybar-w", "activity-gap", "statusbar-gutter",
  // Design system v2: folded into one name per value, or dead.
  "ink-faint", "text-label", "text-label-lh", "text-badge", "text-badge-lh",
  "radius-xs", "radius-control", "radius-container", "radius-overlay", "radius-xl",
  "shadow-sm", "shadow-md", "dropdown-bg", "dropdown-border", "menu-selection-bg", "menu-selection-border",
  "icon-sm", "icon", "icon-lg", "list-inset", "section-h",
  // CountBadge has neutral and warning tones of its own.
  "badge-bg", "badge-fg",
  // Older names that no screen uses any more.
  "sidebar", "tabstrip", "panel", "code-bg", "selected-inactive", "divider", "stroke", "stroke-dim", "card-border",
  "overlay-border", "control-border", "input-border", "warning-bg", "warning-fill", "warning-border",
  "warning-border-strong", "danger-fill", "success-fill", "info-fill",
].map((name) => `--c-${name}`);

/** The design's color table as [dark, light], the same in every scheme; only Midnight's dark canvas and sheet differ. */
export const SHARED_COLORS: Readonly<Record<string, readonly [string, string]>> = {
  "--c-canvas": ["#070707", "#FBFBFB"],
  "--c-tray": ["#0B0B0B", "#F8F8F8"],
  "--c-sheet": ["#121212", "#FFFFFF"],
  "--c-overlay": ["#161616", "#FFFFFF"],
  "--c-well": ["#1C1C1C", "#F4F4F4"],
  "--c-selected": ["#232323", "#EFEFEF"],
  "--c-ink": ["#EDEDED", "#171717"],
  "--c-ink-secondary": ["#C4C4C4", "#404040"],
  "--c-ink-muted": ["#989898", "#6B6B6B"],
  "--c-hairline": ["#242424", "#EBEBEB"],
  "--c-line": ["#FFFFFF1F", "#1717171A"],
  // The design says #8f8f8f in light mode, which is 2.94 to 1 on Well; two steps darker reads the same and passes.
  "--c-edge": ["#737373", "#8D8D8D"],
  "--c-success": ["#4ADE80", "#11783A"],
  "--c-warning": ["#FBBF24", "#8F5404"],
  "--c-waiting": ["#1D1708", "#FFFAEB"],
  "--c-danger": ["#FF8A80", "#C81E1E"],
  "--c-entry-ssh": ["#4ADE80", "#15803D"],
  "--c-entry-rdp": ["#7DB4FF", "#1D5FD8"],
  "--c-entry-vnc": ["#C4A1FF", "#7C3AED"],
  "--c-entry-web": ["#5FD4EA", "#0E7490"],
  "--c-entry-credential": ["#F2C14E", "#A16207"],
  "--c-entry-document": ["#FF9D7A", "#C2410C"],
  "--c-entry-sshkey": ["#FB923C", "#C2410C"],
  "--c-entry-command": ["#FBBF24", "#B45309"],
};

/** Fields and plain buttons keep the usual sheet, so they do not look like holes in a dialog. */
export const MIDNIGHT_DARK: Readonly<Record<string, string>> = {
  "--c-canvas": "#000000",
  "--c-sheet": "#000000",
  "--c-input-bg": "#121212",
  "--c-btn-secondary-bg": "#121212",
};

/** Conduit's own key and link, as [dark, light]. */
export const CONDUIT_COLORS: Readonly<Record<string, readonly [string, string]>> = {
  "--c-btn-primary-bg": ["#0F67F5", "#0F67F5"],
  "--c-btn-primary-fg": ["#FFFFFF", "#FFFFFF"],
  "--c-accent-text": ["#7AB4FF", "#0A4FC4"],
};

/** A second name a token has, each with the design's name for the same color. */
export const ALIASES: Readonly<Record<string, string>> = {
  shell: "canvas", editor: "sheet", "tab-active-bg": "sheet", "checkbox-bg": "input-bg",
  "editor-group-border": "hairline", "checkbox-border": "edge",
};

const WHITE: Rgba = { r: 1, g: 1, b: 1, a: 1 };

interface Gate {
  label: string;
  fg: Rgba;
  bg: Rgba;
  min: number;
}

/** What a page, a pane, a card, a menu and a dialog are made of, hover included. */
const SURFACES = ["canvas", "tray", "sheet", "overlay", "well", "waiting"] as const;
/** What a row, a field or a control sits on. Nothing with a state of its own sits on Waiting but the approval card's sheet. */
export const ROW_SURFACES = ["canvas", "tray", "sheet", "overlay"] as const;
const ENTRY_TYPES = ["ssh", "rdp", "vnc", "web", "credential", "sshkey", "document", "command", "folder"] as const;
const TONES = ["danger", "warning", "success", "info"] as const;
const TEXT = 4.5;
const SHAPE = 3;

function gatesFor(r: TokenResolver): Gate[] {
  const c = (t: string) => r.color(`--c-${t}`);
  const over = (t: string, surface: Rgba) => composite(c(t), surface);
  const gates: Gate[] = [];
  const add = (label: string, fg: Rgba, bg: Rgba, min: number) => gates.push({ label, fg, bg, min });
  const selected = c("selected");

  // Text on every surface it can meet
  for (const s of SURFACES) {
    for (const text of ["ink", "ink-secondary", "ink-muted", "accent-text", "accent-text-hover", "danger", "warning", "success", "info"]) {
      add(`${text} on ${s}`, c(text), c(s), TEXT);
    }
  }
  for (const s of ROW_SURFACES) {
    for (const text of ["ink", "ink-secondary", "ink-muted"]) add(`${text} on hover over ${s}`, c(text), over("hover", c(s)), TEXT);
    for (const tone of TONES) add(`${tone} on hover over ${s}`, c(tone), over("hover", c(s)), TEXT);
  }
  // A selected row turns quiet text and links into the darker roles (the re-scope below); a tone keeps its color.
  for (const text of ["ink", "ink-secondary", "danger", "warning", "success"]) add(`${text} on selected`, c(text), selected, TEXT);
  // A quiet button that is on takes the same darker roles.
  for (const s of ROW_SURFACES) for (const text of ["ink", "ink-secondary"]) add(`${text} on toolbar-active over ${s}`, c(text), over("toolbar-active", c(s)), TEXT);
  add("ink on raised (a count)", c("ink"), c("raised"), TEXT);

  // Text on a tint
  for (const tone of TONES) {
    const tint = tone === "warning" ? "waiting" : `${tone}-bg`;
    add(`${tone} on ${tint}`, c(tone), c(tint), TEXT);
    for (const text of ["ink", "ink-secondary", "ink-muted"]) add(`${text} on ${tint}`, c(text), c(tint), TEXT);
  }

  // Tabs, menus, fields and buttons
  add("tab-fg on canvas (the tab strip)", c("tab-fg"), c("canvas"), TEXT);
  add("tab-fg on well (the tab track)", c("tab-fg"), c("well"), TEXT);
  add("tab-fg-active on tab-active-bg", c("tab-fg-active"), c("tab-active-bg"), TEXT);
  add("tab-fg-hover on tab-hover-bg", c("tab-fg-hover"), c("tab-hover-bg"), TEXT);
  add("ink-secondary on menu-hover-bg", c("ink-secondary"), over("menu-hover-bg", c("overlay")), TEXT);
  add("ink-muted on menu-hover-bg", c("ink-muted"), over("menu-hover-bg", c("overlay")), TEXT);
  for (const s of ROW_SURFACES) for (const state of ["menu-danger-hover-bg", "danger-pressed"]) add(`danger on ${state} over ${s}`, c("danger"), over(state, c(s)), TEXT);
  add("input-placeholder on input-bg", c("input-placeholder"), c("input-bg"), TEXT);
  for (const bg of ["btn-secondary-bg", "btn-secondary-hover"]) add(`btn-secondary-fg on ${bg}`, c("btn-secondary-fg"), c(bg), TEXT);
  for (const bg of ["btn-primary-bg", "btn-primary-hover", "btn-danger-bg", "btn-danger-hover"]) {
    for (const end of ["btn-shade-top", "btn-shade-bottom"]) add(`white on ${bg} under ${end}`, WHITE, over(end, c(bg)), TEXT);
  }

  // The edge of a field or a checkbox shows where to click
  for (const s of [...ROW_SURFACES, "well"]) add(`edge on ${s}`, c("edge"), c(s), SHAPE);
  // A checked box, a radio and a switch that is on: the fill or the line around it stands out from what it lies on
  for (const s of ROW_SURFACES) {
    const clearer = contrast(c("checked-edge"), c(s)) > contrast(c("btn-primary-bg"), c(s)) ? "checked-edge" : "btn-primary-bg";
    add(`a checked control (${clearer}) on ${s}`, c(clearer), c(s), SHAPE);
  }
  add("edge on input-bg", c("edge"), c("input-bg"), SHAPE);
  add("edge-selected on selected", c("edge-selected"), selected, SHAPE);

  // The focus ring, on what the control sits on and on its own fill
  for (const s of SURFACES) add(`focus on ${s}`, c("focus"), c(s), SHAPE);
  add("focus on selected", c("focus"), selected, SHAPE);
  for (const s of ROW_SURFACES) add(`focus on hover over ${s}`, c("focus"), over("hover", c(s)), SHAPE);

  // Shapes: state dots, drawings, drop lines, the bar of a progress on its track
  const shapes = ["state-connected", "state-connecting", "state-error", "favorite", ...ENTRY_TYPES.map((entry) => `entry-${entry}`)];
  for (const shape of shapes) {
    for (const s of [...ROW_SURFACES, "well"]) add(`${shape} on ${s}`, c(shape), c(s), SHAPE);
    for (const s of ROW_SURFACES) add(`${shape} on hover over ${s}`, c(shape), over("hover", c(s)), SHAPE);
    // An entry's color only ever fills its drawing, next to a name in ink: 3 to 1 is the rule for a shape.
    add(`${shape} on selected`, c(shape), selected, SHAPE);
  }
  for (const s of ROW_SURFACES) {
    add(`accent on ${s}`, c("accent"), c(s), SHAPE);
    for (const state of ["toolbar-hover", "toolbar-active"]) add(`ink-muted on ${state} over ${s}`, c("ink-muted"), over(state, c(s)), SHAPE);
  }
  add("progress on its track", c("progress"), selected, SHAPE);
  return gates;
}

/** Every pair of a scheme and mode that is too faint to read or to see, in words. */
export function contrastFailures(rules: TokenRule[], state: { scheme: (typeof SCHEME_IDS)[number]; mode: (typeof MODES)[number] }): string[] {
  return gatesFor(new TokenResolver(cascade(rules, state)))
    .map((gate) => ({ ...gate, ratio: contrast(gate.fg, gate.bg) }))
    .filter((gate) => gate.ratio < gate.min)
    .map((gate) => `${gate.label} in ${state.scheme} ${state.mode} is ${gate.ratio.toFixed(2)} to 1, and needs ${gate.min} to 1`);
}
