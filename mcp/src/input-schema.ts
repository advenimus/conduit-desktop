/**
 * Checks a tool call's arguments against the tool's declared input schema before the tool runs: the
 * JSON Schema keywords the tools use (type, enum, required, properties, items, minimum, maximum,
 * minLength, maxLength, minItems, maxItems). Numbers must be finite. Text length counts UTF-16 units, as
 * the app's own check does. A property the schema does not name is left to the
 * tool, and an optional property given as null counts as left out. The app checks every request
 * again at its socket (electron/ipc-server/request-shapes.ts); this refuses bad input sooner, with
 * the tool's own argument names.
 */

export interface InputSchema {
  readonly type?: string | readonly string[];
  readonly enum?: readonly unknown[];
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, InputSchema>>;
  readonly items?: InputSchema;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
}

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function fitsType(expected: string, actual: string, value: unknown): boolean {
  if (expected === 'number') return (actual === 'number' || actual === 'integer') && Number.isFinite(value as number);
  if (expected === 'object') return actual === 'object';
  return expected === actual;
}

/** What is wrong with `value` at `path`; null when it fits. */
export function inputProblem(schema: InputSchema, value: unknown, path = 'arguments'): string | null {
  if (schema.type !== undefined) {
    const types = typeof schema.type === 'string' ? [schema.type] : schema.type;
    const actual = typeOf(value);
    if (!types.some((t) => fitsType(t, actual, value))) return `${path} must be ${types.join(' or ')}`;
  }
  if (schema.enum && !schema.enum.includes(value)) return `${path} must be one of: ${schema.enum.map((v) => JSON.stringify(v)).join(', ')}`;
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) return `${path} must be at least ${schema.minimum}`;
    if (schema.maximum !== undefined && value > schema.maximum) return `${path} must be at most ${schema.maximum}`;
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      return value === '' ? `${path} may not be empty` : `${path} must have at least ${schema.minLength} characters`;
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${path} must have at most ${schema.maxLength} characters`;
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) return `${path} needs at least ${schema.minItems} items`;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${path} takes at most ${schema.maxItems} items`;
    if (schema.items) {
      for (const [i, item] of value.entries()) {
        const problem = inputProblem(schema.items, item, `${path}[${i}]`);
        if (problem) return problem;
      }
    }
  }
  if (typeOf(value) === 'object' && (schema.properties || schema.required)) {
    const given = value as Record<string, unknown>;
    const required = new Set(schema.required ?? []);
    for (const name of required) {
      if (given[name] === undefined) return `${path}.${name} is required`;
    }
    for (const [name, property] of Object.entries(schema.properties ?? {})) {
      const v = given[name];
      if (v === undefined || (v === null && !required.has(name))) continue;
      const problem = inputProblem(property, v, `${path}.${name}`);
      if (problem) return problem;
    }
  }
  return null;
}
