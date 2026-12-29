/**
 * Follows an expression to the values it can have, as far as they are written out: through constants and later
 * assignments, defaults, choices, objects and small functions, also when another file of the app exports them.
 */
import ts from "typescript";

const { SyntaxKind } = ts;
const EITHER = new Set([SyntaxKind.QuestionQuestionToken, SyntaxKind.BarBarToken]);
const ASSIGNS = new Set([SyntaxKind.EqualsToken, SyntaxKind.PlusEqualsToken, SyntaxKind.QuestionQuestionEqualsToken, SyntaxKind.BarBarEqualsToken]);

const isScope = (node) =>
  ts.isSourceFile(node) || ts.isBlock(node) || ts.isCaseBlock(node) || ts.isModuleBlock(node) || ts.isFunctionLike(node) || ts.isIterationStatement(node, false) || ts.isCatchClause(node);

function scopeOf(node) {
  let scope = node.parent;
  while (!isScope(scope)) scope = scope.parent;
  return scope;
}

/** What each scope of a file declares, as Map(scope, Map(name, entries)). An entry is an expression, or says where to look for one. */
function declarationsOf(tree) {
  const scopes = new Map();
  const assignments = [];
  const put = (scope, name, ...entries) => {
    if (!scopes.has(scope)) scopes.set(scope, new Map());
    const names = scopes.get(scope);
    names.set(name, [...(names.get(name) ?? []), ...entries]);
  };
  const bind = (scope, pattern, value) => {
    if (ts.isIdentifier(pattern)) return put(scope, pattern.text, ...(value ? [value] : []));
    for (const element of pattern.elements) {
      if (!ts.isBindingElement(element)) continue;
      if (element.initializer) bind(scope, element.name, element.initializer);
      const key = element.propertyName ?? element.name;
      const inside = value && ts.isObjectBindingPattern(pattern) && !element.dotDotDotToken && ts.isIdentifier(key) && ts.isIdentifier(element.name);
      bind(scope, element.name, inside ? { object: value, key: key.text } : undefined);
    }
  };
  const importNames = (node) => {
    const from = node.moduleSpecifier.text;
    const { name, namedBindings } = node.importClause ?? {};
    if (name) put(tree, name.text, { from, name: "default" });
    if (namedBindings && ts.isNamespaceImport(namedBindings)) put(tree, namedBindings.name.text, { from, name: "*" });
    if (namedBindings && ts.isNamedImports(namedBindings)) for (const item of namedBindings.elements) put(tree, item.name.text, { from, name: (item.propertyName ?? item.name).text });
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) return importNames(node);
    if (ts.isVariableDeclaration(node)) bind(scopeOf(node), node.name, node.initializer);
    else if (ts.isParameter(node)) bind(node.parent, node.name, node.initializer);
    else if (ts.isFunctionDeclaration(node) && node.name) put(scopeOf(node), node.name.text, node);
    else if (ts.isBinaryExpression(node) && ASSIGNS.has(node.operatorToken.kind) && ts.isIdentifier(node.left)) assignments.push(node);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  for (const { left, right } of assignments) {
    let scope = scopeOf(left);
    while (scope && !scopes.get(scope)?.has(left.text)) scope = scope.parent;
    if (scope) put(scope, left.text, right);
  }
  return scopes;
}

/** What a function gives back, without what the functions inside it do. */
function returnsOf(fn) {
  if (!fn.body) return [];
  if (!ts.isBlock(fn.body)) return [fn.body];
  const found = [];
  const visit = (node) => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) && node.expression) found.push(node.expression);
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(fn.body, visit);
  return found;
}

const isFunction = (node) => ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node);
const isWrapped = (node) => ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node) || ts.isJsxExpression(node);

/** The name of a property, also when it is written ["like this"]. */
export function keyOf(property) {
  const name = property.name && ts.isComputedPropertyName(property.name) ? property.name.expression : property.name;
  return name && (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) ? name.text : null;
}

/** Works each node out once. A name that leads back to itself adds nothing the second time. */
function once(work, whenRound) {
  const results = new WeakMap();
  return (node) => {
    if (!results.has(node)) {
      results.set(node, whenRound);
      results.set(node, work(node));
    }
    return results.get(node);
  };
}

/** `open(from, file)` gives the tree of an imported file, or null for one that is not the app's own. */
export function createNames(open = () => null) {
  const declarations = once(declarationsOf);

  /** What a file exports under a name. Something from outside the app stays { from, name }. */
  const imported = ({ from, name }, tree) => {
    const other = open(from, tree.fileName);
    if (!other) return [{ from, name }];
    if (name === "*") return [other];
    const own = declarations(other).get(other)?.get(name);
    if (own) return own.flatMap((entry) => enter(entry, other));
    for (const statement of other.statements) {
      if (!ts.isExportDeclaration(statement) || !statement.exportClause || !ts.isNamedExports(statement.exportClause)) continue;
      const item = statement.exportClause.elements.find((element) => element.name.text === name);
      const source = item && (item.propertyName ?? item.name);
      if (item) return statement.moduleSpecifier ? imported({ from: statement.moduleSpecifier.text, name: source.text }, other) : follow(source);
    }
    return [];
  };

  const enter = (entry, tree) => {
    if (entry.from) return imported(entry, tree);
    return entry.object ? propertyOf(entry.object, entry.key) : follow(entry);
  };

  /** One property of an object, or every one when `key` is null. */
  const propertyOf = (object, key) =>
    follow(object).flatMap((value) => {
      if (value.from) return value.name === "*" && key ? [{ from: value.from, name: key }] : [];
      if (ts.isSourceFile(value)) return (declarations(value).get(value)?.get(key) ?? []).flatMap((entry) => enter(entry, value));
      if (ts.isArrayLiteralExpression(value)) return value.elements.flatMap(follow);
      if (!ts.isObjectLiteralExpression(value)) return [];
      return propertiesOf(value).filter(({ name }) => key === null || name === key).flatMap((property) => follow(property.value));
    });

  const called = (call) => {
    const name = call.expression.getText();
    const given = (value) => (isFunction(value) ? returnsOf(value).flatMap(follow) : [value]);
    if (/^(?:React\.)?useMemo$/.test(name) || name === "Object.freeze") return call.arguments.slice(0, 1).flatMap(follow).flatMap(given);
    if (name === "Object.assign") return call.arguments.flatMap(follow);
    const functions = follow(call.expression).filter(isFunction);
    return functions.length > 0 ? functions.flatMap(given) : [call];
  };

  const declared = (identifier) => {
    const tree = identifier.getSourceFile();
    const scopes = declarations(tree);
    for (let scope = identifier.parent; scope; scope = scope.parent) {
      const entries = scopes.get(scope)?.get(identifier.text);
      if (entries) return entries.flatMap((entry) => enter(entry, tree));
    }
    return [];
  };

  /** The values an expression can have. One that cannot be told is left out, and a sum or an unknown call comes back as it is. */
  const follow = once((node) => {
    if (isWrapped(node)) return node.expression ? follow(node.expression) : [];
    if (ts.isConditionalExpression(node)) return [node.whenTrue, node.whenFalse].flatMap(follow);
    if (ts.isBinaryExpression(node) && EITHER.has(node.operatorToken.kind)) return [node.left, node.right].flatMap(follow);
    // Only what the test lets through is a value, not the test itself.
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken) return follow(node.right);
    if (ts.isIdentifier(node)) return declared(node);
    if (ts.isPropertyAccessExpression(node)) return propertyOf(node.expression, node.name.text);
    if (ts.isElementAccessExpression(node)) return propertyOf(node.expression, ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : null);
    return ts.isCallExpression(node) ? called(node) : [node];
  }, []);

  /** The properties of an object, with those it spreads in, as { name, value, node }. */
  const propertiesOf = once(
    (object) =>
      object.properties.flatMap((property) => {
        if (ts.isSpreadAssignment(property)) return follow(property.expression).filter(ts.isObjectLiteralExpression).flatMap(propertiesOf);
        const name = keyOf(property);
        if (name === null) return [];
        if (ts.isPropertyAssignment(property)) return [{ name, value: property.initializer, node: property }];
        return ts.isShorthandPropertyAssignment(property) ? [{ name, value: property.name, node: property }] : [];
      }),
    [],
  );

  /** Spells a string, a number or a sum with text in it. A part that cannot be told becomes `unknown`; when that is null, so is the whole. */
  const speller = (unknown) => {
    const part = (node) => {
      const values = follow(node);
      return (values.length === 1 && !values[0].from ? spell(values[0]) : null) ?? unknown;
    };
    const spell = once((node) => {
      if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) return node.text;
      if (ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand)) return `-${node.operand.text}`;
      if (!ts.isTemplateExpression(node) && !isJoin(node)) return null;
      const parts = ts.isTemplateExpression(node) ? [node.head.text, ...node.templateSpans.flatMap((span) => [part(span.expression), span.literal.text])] : [part(node.left), part(node.right)];
      return parts.includes(null) ? null : parts.join("");
    }, null);
    return spell;
  };
  const spellExactly = speller(null);
  const spell = speller("1");

  /** The texts and numbers an expression can be, as { text, node }. */
  const literals = (node) =>
    follow(node).flatMap((value) => {
      const text = value.from ? null : spellExactly(value);
      return text === null ? [] : [{ text, node: value }];
    });

  /** Every piece of text an expression puts together, for a list of classes. */
  const pieces = once((node) => {
    const own = follow(node).flatMap((value) => {
      if (value.from || value === node && ts.isCallExpression(node)) return [];
      if (ts.isStringLiteralLike(value)) return [{ text: value.text, node: value }];
      if (ts.isTemplateExpression(value)) return [{ text: spell(value), node: value }, ...value.templateSpans.flatMap((span) => pieces(span.expression))];
      if (ts.isBinaryExpression(value)) return [value.left, value.right].flatMap(pieces);
      if (ts.isArrayLiteralExpression(value)) return value.elements.flatMap(pieces);
      if (ts.isSpreadElement(value)) return pieces(value.expression);
      if (isFunction(value)) return returnsOf(value).flatMap(pieces);
      return ts.isCallExpression(value) ? pieces(value) : [];
    });
    if (!ts.isCallExpression(node)) return own;
    const list = ts.isPropertyAccessExpression(node.expression) ? pieces(node.expression.expression) : [];
    return [...node.arguments.flatMap(pieces), ...list, ...own];
  }, []);

  return { follow, propertiesOf, spell, literals, pieces };
}

const holdsText = (node) => ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || (ts.isParenthesizedExpression(node) && holdsText(node.expression)) || isJoin(node);

/** A sum with text in it: "text-[" + size + "px]". */
export function isJoin(node) {
  return ts.isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.PlusToken && (holdsText(node.left) || holdsText(node.right));
}
