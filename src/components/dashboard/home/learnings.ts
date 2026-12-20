export type LearningRow<A, M> = { readonly kind: "article"; readonly item: A } | { readonly kind: "memory"; readonly item: M };

/** Knowledge edits and memory changes by agents in one list, newest first; a tie keeps the knowledge edit first. */
export function mergeLearnings<A extends { at: string }, M extends { at: string }>(
  articles: readonly A[],
  memories: readonly M[],
  limit: number,
): LearningRow<A, M>[] {
  const rows: LearningRow<A, M>[] = [
    ...articles.map((item) => ({ kind: "article" as const, item })),
    ...memories.map((item) => ({ kind: "memory" as const, item })),
  ];
  return rows.sort((a, b) => (a.item.at < b.item.at ? 1 : a.item.at > b.item.at ? -1 : 0)).slice(0, limit);
}
