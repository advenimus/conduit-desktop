import { create } from "zustand";

/** An article open in an editor with changes not saved yet. */
export interface UnsavedArticle {
  /** The main process's id of the article's vault. */
  readonly vaultId: string | null;
  readonly name: string;
}

interface UnsavedArticlesState {
  /** By editor: the same article can be open in two places, each with its own draft. */
  byEditor: Record<string, UnsavedArticle>;
}

/** The article editors holding unsaved changes now, so a lock or close the user asks for can name them first. */
export const useUnsavedArticlesStore = create<UnsavedArticlesState>(() => ({ byEditor: {} }));

export function holdUnsaved(editor: string, article: UnsavedArticle): void {
  useUnsavedArticlesStore.setState((s) => ({ byEditor: { ...s.byEditor, [editor]: article } }));
}

export function dropUnsaved(editor: string): void {
  useUnsavedArticlesStore.setState((s) => {
    if (!(editor in s.byEditor)) return s;
    const { [editor]: _gone, ...rest } = s.byEditor;
    return { byEditor: rest };
  });
}

/** The names of the articles with unsaved changes in these vaults, each once. */
export function unsavedArticlesIn(vaultIds: readonly string[]): string[] {
  const names = Object.values(useUnsavedArticlesStore.getState().byEditor)
    .filter((a) => a.vaultId !== null && vaultIds.includes(a.vaultId))
    .map((a) => a.name);
  return [...new Set(names)];
}
