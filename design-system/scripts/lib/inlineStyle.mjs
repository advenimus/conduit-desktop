/** Judges what a screen writes in style={...}, on element.style and in the attributes of a drawing. */
import postcss from "postcss";
import { hasPixels, isOnlyAToken, USE } from "./classes.mjs";
import { bringsColor } from "./colors.mjs";

const TAKES_COLOR = /color$|^(?:background|background-image|fill|stroke|border(?:-\w+)*|outline|filter|backdrop-filter|text-decoration)$/;
const TYPE = /^(?:font-size|line-height|letter-spacing)$/;
const LAYOUT = /^(?:(?:min-|max-)?(?:width|height|inline-size|block-size)|top|right|bottom|left|inset|(?:padding|margin|inset|border)-[\w-]+|grid-(?:template|auto)[\w-]*|padding|margin|gap|row-gap|column-gap|flex|flex-basis|grid|outline-(?:offset|width))$/;
/** Here a bare number is a share, not a length. */
const SHARES = /^(?:flex|grid[\w-]*)$/;

/** fontSize as CSS writes it: font-size. */
export const cssName = (property) => property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** The rule a value breaks, or null. `property` may be written as in CSS or as in React. */
export function judgeStyle(property, value) {
  const name = cssName(property);
  if (name.startsWith("--") || isOnlyAToken(value) || ["", "0", "none", "inherit"].includes(value)) return null;
  if (/shadow$/.test(name)) return { rule: "raw-shadow", use: USE.shadow };
  if (/radius$/.test(name)) return { rule: "raw-corner", use: USE.corner };
  if (/^font(?:-family|-weight)?$/.test(name)) return { rule: "raw-font", use: USE.font };
  if (TYPE.test(name)) return { rule: "raw-size", use: USE.type };
  if (TAKES_COLOR.test(name) && bringsColor(value)) return { rule: "raw-color", use: USE.color };
  // One pixel is a hairline or a point to measure from.
  const pixels = /^-?[\d.]+$/.test(value) ? Math.abs(Number(value)) > 1 && !SHARES.test(name) : hasPixels(value) && !/^-?[01]px$/.test(value);
  return LAYOUT.test(name) && !/style$|color$/.test(name) && pixels ? { rule: "raw-size", use: USE.size } : null;
}

/** CSS found in code can lack a piece that is only known when it runs. What does not parse is left alone. */
export function readableCss(read) {
  try {
    return read();
  } catch (error) {
    if (error.name === "CssSyntaxError") return [];
    throw error;
  }
}

/** The declarations of a style written as text: "color: red; top: 4px". */
export const declarationsIn = (text) =>
  readableCss(() => {
    const found = [];
    postcss.parse(`a{${text}}`).walkDecls(({ prop, value }) => found.push([prop, value]));
    return found;
  });
