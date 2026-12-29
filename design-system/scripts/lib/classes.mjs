/** What a Tailwind class sets, and whether it brings a value of its own instead of a name from the design system. */
import path from "node:path";
import { bringsColor, hasColorValue } from "./colors.mjs";
import { readText } from "./files.mjs";

const PALETTE = "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|mauve|olive|mist|taupe";
const COLORED = "text|bg|border(?:-(?:[xytrblse]|b[se]))?|ring|ring-offset|inset-ring|outline|fill|stroke|divide|from|via|to|placeholder|accent|decoration|caret|shadow|inset-shadow|drop-shadow|text-shadow";
const PALETTE_CLASS = new RegExp(`^(?:${COLORED})-(?:(?:${PALETTE})-\\d{2,3}|white|black)(?:/\\S+)?$`);
const RAMP_CLASS = new RegExp(`^(?:${COLORED})-conduit-\\d{2,3}(?:/\\S+)?$`);
const COLOR_CLASS = new RegExp(`^(?:${COLORED})-(.+?)(?:/[^/]+)?$`);
const TAKES_COLOR = new RegExp(`^(?:${COLORED}|bg-(?:linear|radial|conic)|background(?:-image)?|(?:border|outline)[\\w-]*|[\\w-]*color|(?:backdrop-)?filter|text-decoration)$`);

/** Tailwind's own steps that are not ours. The first three set nothing any more, since theme.css took them out. */
const OTHER_STEPS = [
  [/^text-(?:xs|sm|base|lg|[2-9]?xl)(?:\/\S+)?$/, "raw-size", "type"],
  [/^rounded(?:-(?:[trbl]|[trbl][lr]|[se]|[se][se]))?-(?:xs|sm|[2-4]?xl)$/, "raw-corner", "corner"],
  [/^shadow-(?:2?xs|sm|md|lg|2?xl|inner)$/, "raw-shadow", "shadow"],
  [/^(?:drop|text|inset)-shadow-(?:2?xs|sm|md|lg|2?xl)$/, "raw-shadow", "shadow"],
  [/^font-(?:serif|thin|extralight|light|extrabold|black)$/, "raw-font", "font"],
];

// Tailwind writes a space as "_", which counts as a letter, so a word boundary would miss "0_0_4px_red".
const PIXELS = /(?<![a-z\d.#])(?:\d*\.)?\d+(?:px|pt|pc|cm|mm|in|q)(?![a-z\d])/i;
const TEXT_SIZE = /^(?:-?[\d.]|(?:calc|clamp|min|max)\(|(?:xx?-)?(?:small|large)$|xxx-large$|medium$|smaller$|larger$)/;
const ONLY_A_TOKEN = /^(?:[a-z-]+:)?(?:var\(--[\w-]+\)|--[\w-]+)$/;

export const USE = Object.freeze({
  color: "a color name from README.md, such as text-ink-muted or bg-well",
  ramp: "text-link for links, Button variant=\"primary\" for the main action, bg-selected for a chosen row",
  type: "text-meta, text-body, text-heading, text-dialog, text-title or text-page, which bring their own line height",
  size: "a step of the spacing scale (w-80, p-3), a size name (h-control, h-row, max-w-content), or rem",
  font: "font-sans or font-mono, with font-normal, font-medium or font-semibold",
  corner: "rounded, rounded-chip, rounded-md, rounded-lg, rounded-tray, rounded-dialog or rounded-full",
  shadow: "shadow-raised, shadow-button, shadow-overlay or shadow-modal",
});

/** Splits "hover:bg-x" at the colons outside brackets and leaves the utility without its marks. */
export function utilityOf(token) {
  let depth = 0;
  let start = 0;
  for (let i = 0; i < token.length; i++) {
    if ("[(".includes(token[i])) depth += 1;
    else if ("])".includes(token[i])) depth -= 1;
    else if (token[i] === ":" && depth === 0) start = i + 1;
  }
  return token.slice(start).replace(/^!|!$/g, "").replace(/^-/, "");
}

export const hasPixels = (text) => PIXELS.test(text);
export const isOnlyAToken = (text) => ONLY_A_TOKEN.test(text.trim());

/** [color:red], a class that sets a CSS property by its own name. */
const OWN_PROPERTY = /^\[([a-z-]+):(.+)\]$/;

/** The rule a value written between brackets breaks, or null. `what` is the utility or CSS property it is for. */
function judgeValue(what, given) {
  if (isOnlyAToken(given) || what === "content") return null;
  // "length:13px" says what kind of value follows.
  const value = given.replace(/^[a-z-]+:/, "").replaceAll("_", " ");
  if (/shadow$/.test(what)) return { rule: "raw-shadow", use: USE.shadow };
  if (/^rounded|radius$/.test(what)) return { rule: "raw-corner", use: USE.corner };
  if (/^font(-family|-weight)?$/.test(what)) return { rule: "raw-font", use: USE.font };
  if (hasColorValue(value) || (TAKES_COLOR.test(what) && bringsColor(value))) return { rule: "raw-color", use: USE.color };
  if (/^(leading|tracking|font-size|line-height|letter-spacing)$/.test(what) || (what === "text" && TEXT_SIZE.test(value))) return { rule: "raw-size", use: USE.type };
  if (hasPixels(value)) return { rule: "raw-size", use: USE.size };
  return null;
}

/** The rule a class breaks by bringing its own value: bg-[#fff], text-[13px], bg-red-500. */
export function judgeClass(token) {
  const utility = utilityOf(token);
  if (PALETTE_CLASS.test(utility)) return { rule: "raw-color", use: USE.color };
  if (RAMP_CLASS.test(utility)) return { rule: "raw-color", use: USE.ramp };
  const step = OTHER_STEPS.find(([pattern]) => pattern.test(utility));
  if (step) return { rule: step[1], use: USE[step[2]] };
  if (/^text-[a-z]+\/\[/.test(utility) && hasPixels(utility)) return { rule: "raw-size", use: USE.type };
  const property = OWN_PROPERTY.exec(utility);
  if (property) return property[1].startsWith("--") ? null : judgeValue(property[1], property[2]);
  const arbitrary = /^([a-z][a-z-]*)-\[(.+)\](?:\/\S+)?$/.exec(utility);
  return arbitrary && judgeValue(arbitrary[1], arbitrary[2]);
}

/** The names the tokens give Tailwind, by kind: { color, text, ... }. */
export function themeNames(design) {
  const css = ["theme.css", "app.css"].map((file) => readText(path.join(design, "tokens", file))).join("\n");
  const names = (kind) => new Set([...css.matchAll(new RegExp(`--${kind}-([a-z0-9][\\w-]*?)(?:--[\\w-]+)?:`, "g"))].map((match) => match[1]));
  return { color: names("color"), text: names("text") };
}

const PLACED_HEIGHT = /^(?:h|size)-(?:full|auto|fit|min|max|screen|px|0|[dsl]vh|\d+\/\d+)$/;

/** What a CSS property changes about the look of a part, or null when it only places it. */
export function looksOf(property) {
  if (/shadow$/.test(property)) return "shadow";
  if (/radius$/.test(property)) return "corner";
  if (/^(?:font-size|line-height|letter-spacing)$/.test(property)) return "text size";
  if (/^(?:font|text-transform)/.test(property)) return "font";
  if (/color$|^(?:background|fill|stroke|border|outline)$|^background-image$/.test(property)) return "color";
  return property === "height" ? "size" : null;
}

/**
 * What a class on a shared part changes about its look, or null when it only places the part. Padding and lines are left
 * alone: a container such as Card has none of its own, so screens set the room inside it.
 */
export function restyles(token, names) {
  const utility = utilityOf(token);
  const property = OWN_PROPERTY.exec(utility)?.[1];
  if (property) return looksOf(property);
  if (/^(?:leading|tracking)-/.test(utility) || (utility.startsWith("text-") && names.text.has(utility.slice(5).split("/")[0]))) return "text size";
  if (/^font-|^(?:uppercase|italic)$/.test(utility)) return "font";
  if (/^rounded(?:-|$)/.test(utility)) return "corner";
  if (/^(?:(?:inset|text|drop)-)?shadow(?:-|$)/.test(utility)) return "shadow";
  if (/^(?:h|size)-/.test(utility)) return PLACED_HEIGHT.test(utility) ? null : "size";
  const color = COLOR_CLASS.exec(utility)?.[1];
  if (!color) return null;
  return names.color.has(color) || ["transparent", "current", "inherit"].includes(color) || /^\((?:[a-z-]+:)?--|^\[/.test(color) ? "color" : null;
}
