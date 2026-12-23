/** A memory failure the module skips, logged by the error's kind only: a message may hold paths, ids or text. */
export function logSkipped(what: string, err: unknown): void {
  console.warn(`[memory] ${what}`, { name: err instanceof Error ? err.name : 'Error' });
}
