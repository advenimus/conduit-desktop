const says = (value: unknown): string | undefined => JSON.stringify(value);

/**
 * What a store holds when `next` says the same, so nothing that draws from it draws again. For plain
 * data, as the main process sends it: a Set or a Map has no words here and would always look the same.
 */
export function keepSame<T>(held: T, next: T): T {
  return Object.is(held, next) || says(held) === says(next) ? held : next;
}

/** `keepSame` for a list: each item that says what the one with its id said stays that object, and the list too when all did. */
export function keepSameItems<T>(held: readonly T[], next: readonly T[], idOf: (item: T) => string): readonly T[] {
  const before = new Map(held.map((item) => [idOf(item), item]));
  const kept = next.map((item) => keepSame(before.get(idOf(item)) ?? item, item));
  return kept.length === held.length && kept.every((item, i) => item === held[i]) ? held : kept;
}
