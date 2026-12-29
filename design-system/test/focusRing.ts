import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** How a control shows that the keyboard is on it: README.md, "Focus". */
export type FocusLook = "inside" | "outside" | "fill" | "none";

const LOOK_BY_CLASS: Readonly<Record<string, FocusLook>> = {
  "focus-ring": "inside",
  "focus-ring-outside": "outside",
  "focus-fill": "fill",
};

/** What the part asks for itself, so it holds on any page. */
export function ownFocusLook(el: Element): FocusLook {
  const own = [...el.classList].flatMap((name) => LOOK_BY_CLASS[name] ?? []);
  if (own.length > 1) throw new Error(`Two focus looks on one element: ${el.className}`);
  return own[0] ?? "none";
}

export interface FocusRule {
  selectors: string[];
  offset: string;
  outline: string;
}

function splitTopLevel(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of list) {
    if (ch === "(" || ch === "[") depth += 1;
    if (ch === ")" || ch === "]") depth -= 1;
    if (ch === "," && depth === 0) {
      out.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

const BASE_CSS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "tokens", "base.css");

/** The page-wide focus rules as base.css declares them, so a test follows the stylesheet. What only holds in a contrast theme is left out. */
export function pageFocusRules(): FocusRule[] {
  const css = fs.readFileSync(BASE_CSS, "utf8").replace(/@media \(forced-colors[^{]*\{(?:[^{}]*\{[^}]*\})*\s*\}/g, "");
  const rules = [...css.matchAll(/:where\(([^{]+?)\):focus-visible\s*\{([^}]*)\}/g)];
  return rules.map(([, list, body]) => ({
    selectors: splitTopLevel(list),
    offset: /outline-offset:\s*([^;]+);/.exec(body)?.[1].trim() ?? "",
    outline: /outline:\s*([^;]+);/.exec(body)?.[1].trim() ?? "",
  }));
}

function matching(el: Element): FocusRule[] {
  return pageFocusRules().filter((rule) => rule.selectors.some((selector) => el.matches(selector)));
}

const last = (values: readonly string[]): string => values.filter(Boolean).pop() ?? "";

/** What the app's page-wide rules give an element. They have no specificity, so the last match wins. */
export function pageFocusLook(el: Element): FocusLook {
  const rules = matching(el);
  if (rules.length === 0) return "none";
  if (last(rules.map((rule) => rule.outline)) === "none") return "fill";
  return last(rules.map((rule) => rule.offset)).startsWith("-") ? "inside" : "outside";
}
