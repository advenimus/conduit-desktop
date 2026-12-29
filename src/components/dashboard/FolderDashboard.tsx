import { useMemo, useState } from "react";
import { useEntryStore } from "../../stores/entryStore";
import { useVaultStore } from "../../stores/vaultStore";
import { useOpenEntryIds } from "../../lib/openEntries";
import { useTierStore } from "../../stores/tierStore";
import { getEntryIcon } from "../entries/entryIcons";
import { titleWhenCut } from "../../lib/cutTitle";
import { Button, Card, cx, EmptyState, EntryChip, IconButton, PageHeader, SearchInput, Select } from "@conduit/design-system";
import TypeTiles, { countByType } from "./TypeTiles";
import FolderKnowledgeSection from "../knowledge/FolderKnowledgeSection";
import CheckAllButton from "./folder/CheckAllButton";
import FolderEntryList from "./folder/FolderEntryList";
import OpenAllButton from "./folder/OpenAllButton";
import { CONTENT_WIDTH, PAGE_X, splitGrid } from "./pageLayout";
import {
  FOLDER_SORT_OPTIONS,
  collectFolderItems,
  filterFolderItems,
  openAllIds,
  sortFolderItems,
  type FolderSort,
} from "./folder/folderList";
import { useLastConnected } from "./folder/useLastConnected";
import { useReachability } from "./reachability/useReachability";

interface FolderDashboardProps {
  folderId: string;
}

const SORT_SELECT_ID = "folder-view-sort";

const newEntryIn = (folderId: string) =>
  document.dispatchEvent(new CustomEvent("conduit:new-entry", { detail: { folderId } }));

export default function FolderDashboard({ folderId }: FolderDashboardProps) {
  const entries = useEntryStore((s) => s.entries);
  const folders = useEntryStore((s) => s.folders);
  const lockedEntryIds = useTierStore((s) => s.lockedEntryIds);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<FolderSort>("name");
  const reachability = useReachability();
  const openIds = useOpenEntryIds(useVaultStore((s) => s.activeVaultId));
  const lastConnected = useLastConnected(folderId);

  const folder = folders.find((f) => f.id === folderId);

  const allItems = useMemo(() => collectFolderItems(folderId, entries, folders), [entries, folders, folderId]);

  const subFolderCount = useMemo(
    () => folders.filter((f) => f.parent_id === folderId).length,
    [folders, folderId],
  );

  const typeCounts = useMemo(() => countByType(allItems.map((item) => item.entry)), [allItems]);

  const listed = useMemo(
    () => sortFolderItems(filterFolderItems(allItems, query), sort, { lastConnected, results: reachability.results }),
    [allItems, query, sort, lastConnected, reachability.results],
  );

  if (!folder) {
    return (
      <div className="flex-1 flex items-center justify-center bg-sheet">
        <p className="text-body text-ink-muted">Folder not found</p>
      </div>
    );
  }

  const total = allItems.length;

  const subFolders = subFolderCount > 0 ? ` · ${subFolderCount} sub-folder${subFolderCount === 1 ? "" : "s"}` : "";

  return (
    <div className="@container flex h-full flex-1 flex-col overflow-y-auto bg-sheet [--row-surface:var(--c-sheet)]" data-cv-folder-view={folderId}>
      <div className="shrink-0 border-b border-hairline py-5" data-cv-folder-header="">
        <PageHeader
          className={cx(CONTENT_WIDTH, PAGE_X)}
          kind="entry"
          leading={<EntryChip size="lg" icon={getEntryIcon("folder", true, folder.icon)} color={folder.color || undefined} />}
          title={
            <span className="block truncate" onPointerEnter={titleWhenCut}>
              {folder.name}
            </span>
          }
          // Even digits would widen the hyphen of "sub-folder".
          meta={<span className="normal-nums">{`${total} ${total === 1 ? "entry" : "entries"}${subFolders}`}</span>}
          actions={
            <>
              <CheckAllButton items={listed} checkMany={reachability.checkMany} />
              {/* An empty folder's one filled button is New entry, below. */}
              <OpenAllButton entryIds={openAllIds(listed, (id) => lockedEntryIds.has(id))} variant={total === 0 ? "secondary" : "primary"} />
              <IconButton icon="plus" label="New entry" onClick={() => newEntryIn(folderId)} />
            </>
          }
        />
      </div>

      <div className={cx(CONTENT_WIDTH, PAGE_X, "py-5")}>
        {total === 0 ? (
          <>
            <Card inset="none" className="mb-6">
              <EmptyState
                className="mx-4"
                title="This folder is empty"
                description="Add an entry here, or drag one onto this folder in the tree."
                action={
                  <Button variant="primary" onClick={() => newEntryIn(folderId)}>
                    New entry
                  </Button>
                }
              />
            </Card>
            <div className={splitGrid(null)}>
              <FolderKnowledgeSection folderId={folderId} assetCount={total} />
            </div>
          </>
        ) : (
          <div className={splitGrid("balanced")}>
            <section className="min-w-0">
              <TypeTiles counts={typeCounts} className="mb-2" />
              {/* Side by side, or one over the other where the choice would be cut short. */}
              <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                <SearchInput
                  value={query}
                  onChange={setQuery}
                  placeholder="Search this folder"
                  aria-label="Search this folder"
                  wrapperClassName="min-w-40 max-w-sm flex-1"
                />
                <div className="ml-auto flex max-w-56 min-w-0 grow basis-46 items-center justify-end gap-2">
                  <label htmlFor={SORT_SELECT_ID} className="whitespace-nowrap text-body text-ink-muted">
                    Sort by
                  </label>
                  <Select id={SORT_SELECT_ID} value={sort} onChange={(e) => setSort(e.target.value as FolderSort)} width="filter">
                    {FOLDER_SORT_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <FolderEntryList items={listed} openIds={openIds} lastConnected={lastConnected} reachability={reachability} />
            </section>
            <FolderKnowledgeSection folderId={folderId} assetCount={total} className="mt-8 self-start @5xl:mt-0" />
          </div>
        )}
      </div>
    </div>
  );
}
