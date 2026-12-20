import { useMemo, useState } from "react";
import { useEntryStore } from "../../stores/entryStore";
import { useTierStore } from "../../stores/tierStore";
import { getEntryIcon, getEntryColor } from "../entries/entryIcons";
import { Button, cx, EmptyState, IconButton, PageHeader, SearchInput, Select } from "../ui";
import TypeTiles, { countByType } from "./TypeTiles";
import FolderKnowledgeSection from "../knowledge/FolderKnowledgeSection";
import CheckAllButton from "./folder/CheckAllButton";
import FolderEntryList from "./folder/FolderEntryList";
import OpenAllButton from "./folder/OpenAllButton";
import { CONTENT_WIDTH, splitGrid } from "./pageLayout";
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
      <div className="flex-1 flex items-center justify-center bg-editor">
        <p className="text-body text-ink-muted">Folder not found</p>
      </div>
    );
  }

  const total = allItems.length;
  const FolderIcon = getEntryIcon("folder", true, folder.icon);
  const folderColor = getEntryColor("folder", folder.color);

  return (
    <div className="@container flex-1 flex flex-col bg-editor overflow-y-auto h-full [--row-surface:var(--c-editor)]" data-cv-folder-view={folderId}>
      <div className="border-b border-divider py-5" data-cv-folder-header="">
        <PageHeader
          className={`${CONTENT_WIDTH} px-6`}
          title={
            <span className="flex min-w-0 items-center gap-2">
              <FolderIcon size={20} className={cx("shrink-0", folderColor.className)} style={folderColor.style} />
              <span className="truncate">{folder.name}</span>
            </span>
          }
          meta={`${total} ${total === 1 ? "entry" : "entries"}${subFolderCount > 0 ? ` · ${subFolderCount} sub-folder${subFolderCount === 1 ? "" : "s"}` : ""}`}
          actions={
            <>
              <CheckAllButton items={listed} checkMany={reachability.checkMany} />
              <OpenAllButton entryIds={openAllIds(listed, (id) => lockedEntryIds.has(id))} />
              <IconButton icon="plus" label="New entry" onClick={() => newEntryIn(folderId)} />
            </>
          }
        />
      </div>

      {total === 0 ? (
        <div className="flex flex-1 flex-col">
          <EmptyState
            className="flex-1 justify-center"
            title="This folder is empty"
            action={
              <Button variant="primary" onClick={() => newEntryIn(folderId)}>
                New entry
              </Button>
            }
          />
          <div className={cx(CONTENT_WIDTH, splitGrid(null), "px-6 pb-6")}>
            <FolderKnowledgeSection folderId={folderId} assetCount={total} />
          </div>
        </div>
      ) : (
        <div className={`${CONTENT_WIDTH} px-6 py-6`}>
          <TypeTiles counts={typeCounts} className="mb-4" />
          <div className={splitGrid("balanced")}>
            <section className="min-w-0">
              <div className="mb-3 flex items-center gap-3">
                <SearchInput
                  value={query}
                  onChange={setQuery}
                  placeholder="Search this folder"
                  aria-label="Search this folder"
                  wrapperClassName="max-w-sm"
                />
                <div className="ml-auto flex shrink-0 items-center gap-2">
                  <label htmlFor={SORT_SELECT_ID} className="whitespace-nowrap text-body text-ink-muted">
                    Sort by
                  </label>
                  <Select
                    id={SORT_SELECT_ID}
                    value={sort}
                    onChange={(e) => setSort(e.target.value as FolderSort)}
                    wrapperClassName="w-40"
                  >
                    {FOLDER_SORT_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <FolderEntryList items={listed} lastConnected={lastConnected} reachability={reachability} />
            </section>
            <FolderKnowledgeSection folderId={folderId} assetCount={total} className="mt-8 self-start @5xl:mt-0" />
          </div>
        </div>
      )}
    </div>
  );
}
