import { useLayoutEffect, useRef, useState } from "react";
import { EmptyState } from "../components/EmptyState/EmptyState";
import { NavList, type NavEntry } from "../components/NavList/NavList";
import { SearchInput } from "../components/SearchInput/SearchInput";
import { bestMatch, groupPages, searchPages } from "./registry";

function navEntries(query: string): NavEntry[] {
  return groupPages(searchPages(query)).flatMap(([group, pages]): NavEntry[] => [
    { kind: "label", id: `group:${group}`, label: group },
    ...pages.map(({ name }) => ({ id: name, label: name })),
  ]);
}

/** The list of parts, by group, with search. */
export function Rail({ part, onOpen }: { part: string; onOpen: (part: string) => void }) {
  const [query, setQuery] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const entries = navEntries(query);
  const openFirst = () => {
    const page = bestMatch(query);
    if (page) onOpen(page.name);
  };
  // An address can open a part far down the list.
  useLayoutEffect(() => {
    list.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: "nearest" });
  }, [part, query]);
  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-hairline bg-canvas">
      <div className="flex h-tabstrip shrink-0 items-center gap-1.5 px-5 text-body">
        <span className="font-semibold text-ink">Conduit</span>
        <span className="text-ink-muted">Design system</span>
      </div>
      <div className="px-3 pb-2">
        <SearchInput
          aria-label="Search parts"
          placeholder="Search parts"
          value={query}
          onChange={setQuery}
          onKeyDown={(e) => {
            if (e.key === "Enter") openFirst();
          }}
        />
      </div>
      <div ref={list} className="min-h-0 flex-1 scroll-py-3 overflow-y-auto px-3 pb-4">
        {entries.length > 0 ? <NavList aria-label="Parts" items={entries} value={part} onChange={onOpen} /> : <EmptyState compact title="No part has that name" />}
      </div>
    </aside>
  );
}
