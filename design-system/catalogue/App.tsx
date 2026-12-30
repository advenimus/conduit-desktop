import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { preloadAllIconPacks } from "../icons";
import { applyCatalogueState, catalogueSearch, readCatalogueState, type CatalogueState } from "./catalogueState";
import { PartPage } from "./PartPage";
import { Rail } from "./Rail";
import { DEFAULT_PAGE, findPage } from "./registry";
import { installStateMirror, setReducedMotion, watchStyles } from "./stateMirror";
import { Toolbar } from "./Toolbar";

/** Says on <html> that fonts, every icon set and forced states are in, for the script that takes the pictures. */
const READY = "data-catalogue-ready";

function useLook(state: CatalogueState): void {
  const { scheme, mode, pack, reducedMotion } = state;
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.removeAttribute(READY);
    let stale = false;
    // The Icons page draws the sets side by side, so the chosen one alone is not enough.
    Promise.all([applyCatalogueState(state), preloadAllIconPacks(), document.fonts?.ready])
      .then(() => {
        if (!stale) root.setAttribute(READY, "");
      })
      .catch((error: unknown) => console.error("[catalogue] Could not apply the look", error));
    return () => {
      stale = true;
    };
  }, [scheme, mode, pack]);

  useLayoutEffect(() => {
    const refresh = () => {
      installStateMirror();
      setReducedMotion(reducedMotion);
    };
    refresh();
    return watchStyles(refresh);
  }, [reducedMotion]);
}

export function App() {
  const [state, setState] = useState<CatalogueState>(() => readCatalogueState(window.location.search));
  const scroller = useRef<HTMLElement>(null);
  useLook(state);

  useEffect(() => {
    window.history.replaceState(null, "", catalogueSearch(state));
    const goBack = () => setState(readCatalogueState(window.location.search));
    window.addEventListener("popstate", goBack);
    return () => window.removeEventListener("popstate", goBack);
  }, []);

  const change = (next: Partial<CatalogueState>) => {
    const changed = { ...state, ...next };
    if (changed.part === state.part) {
      window.history.replaceState(null, "", catalogueSearch(changed));
    } else {
      window.history.pushState(null, "", catalogueSearch(changed));
      scroller.current?.scrollTo?.({ top: 0 });
    }
    setState(changed);
  };

  const page = findPage(state.part) ?? findPage(DEFAULT_PAGE);
  if (!page) return null;
  if (state.bare) return <main className="min-h-screen bg-sheet"><PartPage page={page} /></main>;
  return (
    <div className="flex h-screen bg-canvas text-ink">
      <Rail part={page.name} onOpen={(part) => change({ part })} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Toolbar state={state} group={page.show.group} onChange={change} />
        <main ref={scroller} className="min-h-0 flex-1 overflow-y-auto bg-sheet [scrollbar-gutter:stable]">
          <PartPage key={page.name} page={page} />
        </main>
      </div>
    </div>
  );
}
