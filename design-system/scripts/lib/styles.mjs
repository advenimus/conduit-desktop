/** Reads one stylesheet of the app. Layout in pixels is fine in there: hairlines and window bars have no class. */
import postcss from "postcss";
import { hasPixels, isOnlyAToken, judgeClass } from "./classes.mjs";
import { bringsColor, hasColorValue } from "./colors.mjs";

const TAKES_COLOR = /color$|^(?:background(?:-image)?|fill|stroke|border(?:-\w+)*|outline|(?:backdrop-)?filter|text-decoration)$/;
/** Sizes that follow the text around them, and what a reset says. */
const FOLLOWS = /^(?:inherit|initial|unset|normal|0|[\d.]+(?:%|em)?)$/;

function judge(property, value) {
  if (property.startsWith("--")) return hasColorValue(value) ? { rule: "raw-color", use: "a color token, such as var(--c-ink-muted)" } : null;
  if (/shadow$/.test(property) && value !== "none" && !isOnlyAToken(value)) return { rule: "raw-shadow", use: "var(--c-shadow-raised) or another shadow token; a border for a line" };
  if (/radius$/.test(property) && (hasPixels(value) || /[\d.]r?em\b/.test(value))) return { rule: "raw-corner", use: "var(--c-radius-md) or another corner token" };
  if (hasColorValue(value) || (TAKES_COLOR.test(property) && bringsColor(value))) return { rule: "raw-color", use: "a color token, such as var(--c-ink-muted)" };
  if (/^font(?:-family)?$/.test(property) && !/var\(--c-font|^inherit$/.test(value)) return { rule: "raw-font", use: "var(--c-font-ui) or var(--c-font-mono)" };
  if (property === "font-weight" && /^(?:\d+|bold|bolder|lighter)$/.test(value)) return { rule: "raw-font", use: "var(--c-weight-medium) or another weight token" };
  const isSize = property === "font" ? hasPixels(value) : /^(?:font-size|line-height|letter-spacing)$/.test(property) && !isOnlyAToken(value) && !FOLLOWS.test(value);
  return isSize ? { rule: "raw-size", use: "var(--c-text-body) with var(--c-text-body-lh), or another type token" } : null;
}

export function checkStylesheet(source, file) {
  const findings = [];
  const css = postcss.parse(source, { from: file });
  css.walkDecls((declaration) => {
    const broken = judge(declaration.prop, declaration.value);
    if (broken) findings.push({ file, line: declaration.source.start.line, ...broken, found: `${declaration.prop}: ${declaration.value.replace(/\s+/g, " ")}` });
  });
  css.walkAtRules("apply", (rule) => {
    for (const token of rule.params.split(/\s+/)) {
      const broken = judgeClass(token);
      if (broken) findings.push({ file, line: rule.source.start.line, ...broken, found: `@apply ${token}` });
    }
  });
  return findings.sort((a, b) => a.line - b.line);
}
