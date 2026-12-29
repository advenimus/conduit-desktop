/** Reads one screen of the app with TypeScript's own parser and lists what it draws by hand instead of taking from the design system. */
import ts from "typescript";
import { judgeClass, looksOf, restyles, USE } from "./classes.mjs";
import { bringsColor, hasColorValue, isColorText } from "./colors.mjs";
import { handMade } from "./handMade.mjs";
import { cssName, declarationsIn, judgeStyle, readableCss } from "./inlineStyle.mjs";
import { createNames, isJoin, keyOf } from "./names.mjs";
import { checkStylesheet } from "./styles.mjs";

/** The design system by its name, or by a path into its folder. The icons are drawings, not parts. */
const PARTS = /^@conduit\/design-system$|(?:^|\/)design-system\/(?!icons(?:\/|$))/;

/** These set neither a color nor a text size: they take both from the words around them, or from className. */
const LIKE_TEXT = new Set(["IconSlot", "Spinner"]);

/** Attributes that hold words or an address, where "#ffffff" is an example and "#abc" a place on the page. */
const NEVER_A_COLOR = new Set(["placeholder", "title", "alt", "label", "aria-label", "aria-description", "href", "to", "id"]);

/** What a drawing says in attributes and CSS says in a style. */
const DRAWN_COLOR = /^(?:fill|stroke|color|stopColor|floodColor)$/;
const DRAWN_TYPE = /^font(?:Size|Family|Weight)$/;
const CANVAS_COLOR = /^(?:fillStyle|strokeStyle|shadowColor)$/;

const isText = (node) => ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node);
const wordsOf = (text) => text.split(/\s+/).filter(Boolean);
const isStyleOf = (node) => ts.isPropertyAccessExpression(node) && node.name.text === "style";

export const parseScreen = (source, file) => ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

/** Every finding of one screen, in the order of its lines. `themed` comes from themeNames(), `names` from createNames(). */
export function checkTree(tree, themed, names) {
  const file = tree.fileName;
  const findings = [];
  const lineOf = (position) => tree.getLineAndCharacterOfPosition(position).line + 1;
  const add = (position, finding) => findings.push({ file, line: lineOf(position), ...finding });
  const isHere = (node) => node.getSourceFile() === tree;

  /** Colors, and properties of a style, that are on the list already. A constant can be used in many places and is written once. */
  const listed = new Set();
  const listOnce = (node, position, finding) => {
    if (listed.has(node)) return;
    listed.add(node);
    add(position, finding);
  };

  const readText = (node) => {
    const start = node.getStart(tree) + 1;
    for (const match of node.text.matchAll(/\S+/g)) {
      const broken = judgeClass(match[0]);
      if (broken) add(start + match.index, { ...broken, found: match[0] });
    }
    const isWords = ts.isJsxAttribute(node.parent) && NEVER_A_COLOR.has(node.parent.name.getText());
    if (!isWords && isColorText(node.text)) listOnce(node, start, { rule: "raw-color", found: node.text.trim(), use: USE.color });
  };

  /** Classes put together from pieces, such as `text-[${size}px]`. A whole class in one piece is found where that is written. */
  const readJoined = (node) => {
    const whole = names.spell(node);
    if (whole === null) return;
    const inside = ts.isTemplateExpression(node) ? node.templateSpans.map((span) => span.expression) : [node.left, node.right];
    const pieces = new Set(inside.flatMap((piece) => names.pieces(piece)).flatMap(({ text }) => wordsOf(text)));
    if (ts.isTemplateExpression(node)) for (const literal of [node.head, ...node.templateSpans.map((span) => span.literal)]) wordsOf(literal.text).forEach((word) => pieces.add(word));
    for (const word of wordsOf(whole)) {
      const broken = !pieces.has(word) && judgeClass(word);
      if (broken) add(node.getStart(tree), { ...broken, found: word });
    }
  };

  /** Judges what is written out for one property. `owner` is where it is set. */
  const judgeWritten = (property, value, position, owner) => {
    for (const { text, node } of names.literals(value)) {
      const broken = judgeStyle(property, text);
      if (!broken) continue;
      const isWrittenColor = broken.rule === "raw-color" && hasColorValue(text);
      // A color like #fff is found where it is written. Another file's number or font can be one the code works with too.
      const isElsewhere = node.getSourceFile() !== owner.getSourceFile() && broken.rule !== "raw-color";
      if (isElsewhere || (isWrittenColor && !isHere(node))) continue;
      const finding = { ...broken, found: `style ${property}: ${text}` };
      if (isWrittenColor) listOnce(node, position, finding);
      else add(position, finding);
    }
  };

  const readStyle = (value, fallback) => {
    for (const object of names.follow(value).filter(ts.isObjectLiteralExpression)) {
      for (const property of names.propertiesOf(object)) {
        if (listed.has(property.node)) continue;
        listed.add(property.node);
        judgeWritten(property.name, property.value, (isHere(property.node) ? property.node : fallback).getStart(tree), property.node);
      }
    }
  };

  const readStyleText = (value, position) => {
    for (const text of names.literals(value).map((literal) => literal.text)) {
      for (const [property, given] of declarationsIn(text)) {
        const broken = judgeStyle(property, given);
        if (broken) add(position, { ...broken, found: `style ${property}: ${given}` });
      }
    }
  };

  /** An element's attributes, with those it spreads in, as { name, value, at }. One without a value is on. */
  const attributesOf = (attributes) =>
    attributes.flatMap((attribute) => {
      if (ts.isJsxAttribute(attribute)) return [{ name: attribute.name.getText(), value: attribute.initializer, at: attribute }];
      return propsOf(attribute.expression, attribute);
    });
  const propsOf = (value, at) => names.follow(value).filter(ts.isObjectLiteralExpression).flatMap((object) => names.propertiesOf(object)).map((property) => ({ name: property.name, value: property.value, at: isHere(property.node) ? property.node : at }));

  /** What an element is: { tag } for one of the page's own, { part } for one of the design system's. */
  const kindsOf = (tag) => {
    if (ts.isIdentifier(tag) && /^[a-z]/.test(tag.text) && ts.isJsxOpeningLikeElement(tag.parent)) return [{ tag: tag.text }];
    return names.follow(tag).flatMap((value) => {
      if (value.from) return PARTS.test(value.from) ? [{ part: value.name }] : [];
      return ts.isStringLiteralLike(value) ? [{ tag: value.text }] : [];
    });
  };

  const readPart = (part, attributes) => {
    const say = (at, attribute, given, changed) => add(at.getStart(tree), { rule: "restyled-part", found: `<${part} ${attribute}="${given}">`, use: `className only to place ${part}; its ${changed} comes from its props. A look it lacks is a new prop` });
    const mayChange = (changed) => LIKE_TEXT.has(part) && ["color", "text size"].includes(changed);
    for (const { name, value, at } of attributes) {
      if (!value) continue;
      if (/^className$|ClassName$/.test(name)) {
        for (const token of new Set(names.pieces(value).flatMap(({ text }) => wordsOf(text)))) {
          const changed = restyles(token, themed);
          if (changed && !judgeClass(token) && !mayChange(changed)) say(at, name, token, changed);
        }
      }
      if (name !== "style") continue;
      for (const property of names.follow(value).filter(ts.isObjectLiteralExpression).flatMap((object) => names.propertiesOf(object))) {
        const changed = looksOf(cssName(property.name));
        const given = names.literals(property.value).map(({ text }) => text).filter((text) => !["", "none", "inherit", "100%", "auto"].includes(text));
        const isListed = given.some((text) => judgeStyle(property.name, text));
        if (changed && !mayChange(changed) && !isListed && given.length > 0) say(at, "style", `${property.name}: ${given[0]}`, changed);
      }
    }
  };

  const readElement = (node, tag, attributes) => {
    for (const { name, value, at } of attributes) if (name === "style" && value) readStyle(value, at);
    for (const kind of kindsOf(tag)) {
      if (kind.part) {
        readPart(kind.part, attributes);
        continue;
      }
      const texts = (name) => attributes.filter((attribute) => attribute.name === name).flatMap(({ value }) => (value ? names.literals(value).map(({ text }) => text) : ["true"]));
      const made = handMade(kind.tag, texts);
      if (made) add(node.getStart(tree), { rule: "hand-made", ...made });
      for (const { name, value, at } of attributes) {
        if (!value || !(DRAWN_COLOR.test(name) || DRAWN_TYPE.test(name))) continue;
        for (const { text, node: written } of names.literals(value)) {
          const isColor = DRAWN_COLOR.test(name);
          if (isColor && bringsColor(text) && !hasColorValue(text)) listOnce(written, at.getStart(tree), { rule: "raw-color", found: `${name}="${text}"`, use: "currentColor, with a color name in className" });
          const broken = !isColor && judgeStyle(name, text);
          if (broken) add(at.getStart(tree), { ...broken, found: `${name}="${text}"` });
        }
      }
    }
  };

  /** element.style.color = "white", and the other ways to set a style from code. */
  const readAssignment = ({ left, right }) => {
    if (!ts.isPropertyAccessExpression(left)) return;
    if (isStyleOf(left.expression) && left.name.text === "cssText") readStyleText(right, left.getStart(tree));
    else if (isStyleOf(left.expression)) judgeWritten(left.name.text, right, left.getStart(tree), left);
    else if (CANVAS_COLOR.test(left.name.text)) judgeWritten("color", right, left.getStart(tree), left);
  };

  const readCall = (node) => {
    const [first, second] = node.arguments;
    const name = node.expression.getText(tree);
    const isCreate = /^(?:React\.)?createElement$/.test(name) || ts.isIdentifier(node.expression) && names.follow(node.expression).some((value) => value.from === "react" && value.name === "createElement");
    if (isCreate && first) readElement(node, first, second ? propsOf(second, second) : []);
    if (name === "Object.assign" && first && isStyleOf(first)) readStyle(second, node);
    if (!ts.isPropertyAccessExpression(node.expression) || !second) return;
    const property = ts.isStringLiteralLike(first) ? first.text : "";
    if (node.expression.name.text === "setProperty" && isStyleOf(node.expression.expression)) judgeWritten(property, second, node.getStart(tree), node);
    if (node.expression.name.text === "setAttribute" && property === "style") readStyleText(second, node.getStart(tree));
  };

  const readStyleElement = (element) => {
    for (const child of element.children) {
      if (!ts.isJsxExpression(child) || !child.expression) continue;
      for (const { text, node } of names.pieces(child.expression)) {
        const start = isHere(node) ? node : child;
        for (const finding of readableCss(() => checkStylesheet(text, file))) add(start.getStart(tree), { ...finding, line: lineOf(start.getStart(tree)) + finding.line - 1 });
      }
    }
  };

  const isTypedStyle = (type) => /\bCSSProperties\b/.test(type?.getText(tree) ?? "");
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node)) return;
    if (isText(node)) readText(node);
    else if (ts.isJsxOpeningLikeElement(node)) readElement(node, node.tagName, attributesOf([...node.attributes.properties]));
    else if (ts.isJsxElement(node) && node.openingElement.tagName.getText(tree) === "style") readStyleElement(node);
    else if (ts.isCallExpression(node)) readCall(node);
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) readAssignment(node);
    else if (ts.isPropertyAssignment(node) && keyOf(node) === "style") readStyle(node.initializer, node);
    else if ((ts.isVariableDeclaration(node) && node.initializer && isTypedStyle(node.type)) || ((ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) && isTypedStyle(node.type))) readStyle(node.initializer ?? node.expression, node);
    if (ts.isTemplateExpression(node) || (isJoin(node) && !isJoin(node.parent))) readJoined(node);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return findings.sort((a, b) => a.line - b.line);
}

/** The same for the text of one file on its own. */
export const checkScreen = (source, file, themed) => checkTree(parseScreen(source, file), themed, createNames());
