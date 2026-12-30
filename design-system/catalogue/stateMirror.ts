/**
 * Forced states for the catalogue. Only one element can hold focus or the pointer, so the catalogue copies
 * every stylesheet rule that uses :focus-visible, :focus, :focus-within, :hover or :active and swaps
 * the pseudo-class for an attribute that names the states, for example data-force="hover active".
 * The copies keep their @layer, @media and parent selectors (Tailwind's dev output nests variants),
 * so a forced ring is drawn by the real rules.
 */

// An escaped colon belongs to a class name (.enabled\:hover\:bg-x), so each pattern skips a colon after a backslash.
const SWAPS: ReadonlyArray<[RegExp, string]> = [
  [/(?<!\\):focus-within/g, ':is([data-force~="focus"], :has([data-force~="focus"]))'],
  [/(?<!\\):focus-visible/g, '[data-force~="focus"]'],
  [/(?<!\\):focus(?![\w-])/g, '[data-force~="focus"]'],
  [/(?<!\\):hover(?![\w-])/g, '[data-force~="hover"]'],
  [/(?<!\\):active(?![\w-])/g, '[data-force~="active"]'],
];

const STATE = /(?<!\\):(focus-within|focus-visible|focus|hover|active)(?![\w-])/;
// A copy of `:not(:hover)` would match the forced element's neighbours, not the element.
const NEGATED_STATE = /:not\([^)]*(?<!\\):(focus|hover|active)/;

export const MIRROR_STYLE_ID = "catalogue-state-mirror";
export const REDUCED_MOTION_STYLE_ID = "catalogue-reduced-motion";
const OWN_STYLES: readonly string[] = [MIRROR_STYLE_ID, REDUCED_MOTION_STYLE_ID];

/** The parts of CSSRule the mirror reads; plain objects in tests. */
export interface RuleLike {
  selectorText?: string;
  style?: { cssText: string };
  cssRules?: ArrayLike<RuleLike>;
  conditionText?: string;
  media?: unknown;
  name?: string;
}

function mirrorSelector(selector: string): string {
  return SWAPS.reduce((acc, [pattern, replacement]) => acc.replace(pattern, replacement), selector);
}

function wrap(text: string, contexts: ReadonlyArray<string>): string {
  return contexts.reduceRight((inner, context) => `${context} { ${inner} }`, text);
}

function groupContext(rule: RuleLike): string | null {
  // @keyframes also has a name and child rules, but no selectors to mirror.
  if (typeof (rule as { findRule?: unknown }).findRule === "function") return null;
  if (rule.media !== undefined) return `@media ${rule.conditionText ?? (rule.media as { mediaText?: string }).mediaText ?? ""}`;
  if (rule.conditionText !== undefined) return `@supports ${rule.conditionText}`;
  if (typeof rule.name === "string") return `@layer ${rule.name}`;
  return null;
}

/** Mirrored copies of the state rules in `rules`. `underState`: an enclosing selector already had a state. */
export function mirrorRules(rules: ArrayLike<RuleLike>, contexts: ReadonlyArray<string> = [], underState = false): string[] {
  const out: string[] = [];
  for (const rule of Array.from(rules)) {
    if (typeof rule.selectorText === "string") {
      const selector = rule.selectorText;
      const stated = STATE.test(selector) && !NEGATED_STATE.test(selector);
      const mirrored = stated || underState;
      if (mirrored && rule.style?.cssText) out.push(wrap(`${stated ? mirrorSelector(selector) : selector} { ${rule.style.cssText} }`, contexts));
      if (rule.cssRules && rule.cssRules.length > 0) {
        out.push(...mirrorRules(rule.cssRules, [...contexts, stated ? mirrorSelector(selector) : selector], mirrored));
      }
    } else if (rule.cssRules) {
      const context = groupContext(rule);
      if (context) out.push(...mirrorRules(rule.cssRules, [...contexts, context], underState));
    } else if (underState && rule.style?.cssText) {
      // Declarations inside a nested @media (CSSNestedDeclarations): they belong to the enclosing selector.
      out.push(wrap(rule.style.cssText, contexts));
    }
  }
  return out;
}

const REDUCED_MOTION = /prefers-reduced-motion:\s*reduce/;

/** What the page's rules say for reduced motion, taken out of their @media so the catalogue's switch can apply them. */
export function reducedMotionRules(rules: ArrayLike<RuleLike>, contexts: ReadonlyArray<string> = [], reduced = false): string[] {
  const out: string[] = [];
  for (const rule of Array.from(rules)) {
    const selector = rule.selectorText;
    if (reduced && rule.style?.cssText) out.push(wrap(selector === undefined ? rule.style.cssText : `${selector} { ${rule.style.cssText} }`, contexts));
    if (!rule.cssRules || rule.cssRules.length === 0) continue;
    const context = selector ?? groupContext(rule);
    if (context === null) continue;
    const asked = selector === undefined && REDUCED_MOTION.test(context);
    out.push(...reducedMotionRules(rule.cssRules, asked ? contexts : [...contexts, context], reduced || asked));
  }
  return out;
}

function pageRules(doc: Document): RuleLike[] {
  return Array.from(doc.styleSheets).flatMap((sheet) => {
    if (sheet.ownerNode instanceof Element && OWN_STYLES.includes(sheet.ownerNode.id)) return [];
    try {
      return Array.from(sheet.cssRules) as unknown as RuleLike[];
    } catch (error) {
      console.warn("[catalogue] Skipping a stylesheet whose rules cannot be read", error);
      return [];
    }
  });
}

/** Our copies stand in the body: after every stylesheet of the page, and out of sight of watchStyles. */
function writeStyle(doc: Document, id: string, rules: readonly string[]): number {
  const style = doc.getElementById(id) ?? doc.body.appendChild(Object.assign(doc.createElement("style"), { id }));
  style.textContent = rules.join("\n");
  return rules.length;
}

/** Builds the mirrored rules from the loaded stylesheets. Returns how many rules it copied. */
export function installStateMirror(doc: Document = document): number {
  return writeStyle(doc, MIRROR_STYLE_ID, mirrorRules(pageRules(doc)));
}

/** Plays the page as if the system asked for reduced motion. Returns how many rules it copied. */
export function setReducedMotion(on: boolean, doc: Document = document): number {
  return writeStyle(doc, REDUCED_MOTION_STYLE_ID, on ? reducedMotionRules(pageRules(doc)) : []);
}

/** Calls back when the page's stylesheets change: the dev server swaps them while someone works on a part. */
export function watchStyles(onChange: () => void, doc: Document = document): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(doc.head, { childList: true, characterData: true, subtree: true });
  return () => observer.disconnect();
}
