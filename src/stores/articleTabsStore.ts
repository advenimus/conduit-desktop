import { create } from "zustand";
import { useSessionStore } from "./sessionStore";

/** One open article: it belongs to its vault, so it stays open (and keeps its draft) whichever vault is in front. */
export interface ArticleTab {
  /** The main process's id of the article's vault; null only before the first lists loaded. */
  readonly vaultId: string | null;
  readonly articleId: string;
}

/** Tells two open articles apart, even when two open vaults (a copy and its source) hold the same article id. */
export const articleTabKey = (tab: ArticleTab): string => `${tab.vaultId ?? ""}/${tab.articleId}`;

/** Articles opened inside a dashboard tab (an asset's Info, a folder, the Knowledge page), like browser tabs. */
export interface ArticleTabs {
  open: ArticleTab[];
  /** The key of the shown article; null shows the dashboard itself. */
  active: string | null;
}

interface ArticleTabsState {
  byHost: Record<string, ArticleTabs>;
  openTab: (host: string, tab: ArticleTab) => void;
  closeTab: (host: string, key: string) => void;
  activate: (host: string, key: string | null) => void;
  /** Drops an article from every host, for example after it was deleted. */
  closeEverywhere: (tab: ArticleTab) => void;
  /** The signed-in account ended: every open article closes. */
  endAccount: () => void;
}

const EMPTY: ArticleTabs = { open: [], active: null };

export const useArticleTabsStore = create<ArticleTabsState>((set) => ({
  byHost: {},
  openTab: (host, tab) =>
    set((s) => {
      const tabs = s.byHost[host] ?? EMPTY;
      const key = articleTabKey(tab);
      const open = tabs.open.some((t) => articleTabKey(t) === key) ? tabs.open : [...tabs.open, tab];
      return { byHost: { ...s.byHost, [host]: { open, active: key } } };
    }),
  closeTab: (host, key) =>
    set((s) => {
      const tabs = s.byHost[host] ?? EMPTY;
      const index = tabs.open.findIndex((t) => articleTabKey(t) === key);
      if (index === -1) return s;
      const open = tabs.open.filter((_, i) => i !== index);
      // Like a browser: closing the active tab shows its neighbor, or the dashboard when none is left.
      const neighbor = open[index] ?? open[index - 1];
      const active = tabs.active === key ? (neighbor ? articleTabKey(neighbor) : null) : tabs.active;
      return { byHost: { ...s.byHost, [host]: { open, active } } };
    }),
  activate: (host, key) =>
    set((s) => ({ byHost: { ...s.byHost, [host]: { ...(s.byHost[host] ?? EMPTY), active: key } } })),
  closeEverywhere: (tab) =>
    set((s) => {
      const key = articleTabKey(tab);
      const byHost: Record<string, ArticleTabs> = {};
      for (const [host, tabs] of Object.entries(s.byHost)) {
        const open = tabs.open.filter((t) => articleTabKey(t) !== key);
        const last = open[open.length - 1];
        byHost[host] = { open, active: tabs.active === key ? (last ? articleTabKey(last) : null) : tabs.active };
      }
      return { byHost };
    }),
  endAccount: () => set({ byHost: {} }),
}));

export const selectArticleTabs = (host: string) => (s: ArticleTabsState): ArticleTabs => s.byHost[host] ?? EMPTY;

// A closed dashboard tab forgets its articles, so reopening the asset starts clean.
useSessionStore.subscribe((state) => {
  const hosts = Object.keys(useArticleTabsStore.getState().byHost);
  const gone = hosts.filter((host) => !state.sessions.some((s) => s.id === host));
  if (gone.length === 0) return;
  useArticleTabsStore.setState((s) => {
    const byHost = { ...s.byHost };
    for (const host of gone) delete byHost[host];
    return { byHost };
  });
});
