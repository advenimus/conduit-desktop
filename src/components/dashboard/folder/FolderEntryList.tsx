import { useEntryStore } from "../../../stores/entryStore";
import { titleWhenCut } from "../../../lib/cutTitle";
import { openDashboardForEntry } from "../../../lib/openDashboard";
import EntryTypeChip from "../../entries/EntryTypeChip";
import { useAddressOnRight } from "../../vault-panel/panelSettings";
import { Card, cx, EmptyState, IconButton, isNumeric, ListRow, Spinner, Tag } from "@conduit/design-system";
import { formatRelativeTime } from "../relativeTime";
import { reachabilityText } from "../reachability/reachabilityCopy";
import { isCheckable } from "../reachability/reachabilityTarget";
import type { UseReachability } from "../reachability/useReachability";
import { rowDescriptionParts, type FolderListItem } from "./folderList";

interface FolderEntryListProps {
  items: readonly FolderListItem[];
  lastConnected: ReadonlyMap<string, string>;
  /** The entries with an open session. */
  openIds: ReadonlySet<string>;
  reachability: Pick<UseReachability, "results" | "checking" | "check">;
}

interface FolderEntryRowProps extends Omit<FolderEntryListProps, "items" | "openIds"> {
  item: FolderListItem;
  open: boolean;
  /** Some row can be checked, so every row keeps the column for the answer. */
  checkable: boolean;
}

function openItem({ entry }: FolderListItem) {
  if (entry.entry_type === "credential") openDashboardForEntry(entry.id);
  else void useEntryStore.getState().openEntry(entry.id);
}

/** The host, then the subfolder path. */
function RowFacts({ host, where }: { host: string | null; where: string | null }) {
  return (
    <span className="block truncate text-meta font-normal text-ink-muted" onPointerEnter={titleWhenCut}>
      {host && <span className={cx(isNumeric(host) && "tabular-nums")}>{host}</span>}
      {host && where && " · "}
      {where}
    </span>
  );
}

function RowState({ item, reachability }: Pick<FolderEntryRowProps, "item" | "reachability">) {
  const { id } = item.entry;
  if (reachability.checking.has(id)) {
    return (
      <span className="flex text-meta font-normal text-ink-muted">
        <Spinner size={12} text="Checking..." />
      </span>
    );
  }
  const result = reachability.results[id];
  if (!result) return null;
  const text = reachabilityText(result);
  return (
    <Tag tone={text.tone} title={text.detail}>
      {text.badge}
    </Tag>
  );
}

/**
 * Name and facts side by side, one over the other in a narrow list, then the state. The state stands in the
 * name's part of the row, not beside the time, so the actions that cover the time never hide it. Its column is
 * there before the first check, so nothing moves when the answers come in; in a very narrow list it takes only
 * the room it needs, so the names are not cut for it.
 */
function FolderEntryRow({ item, open, lastConnected, reachability, checkable }: FolderEntryRowProps) {
  const { entry } = item;
  const last = lastConnected.get(entry.id);
  const addressShown = useAddressOnRight();
  const described = rowDescriptionParts(item);
  const parts = { ...described, host: addressShown ? described.host : null };
  const hasFacts = Boolean(parts.host || parts.where);
  const hasState = reachability.checking.has(entry.id) || Boolean(reachability.results[entry.id]);

  return (
    <ListRow
      data-cv-folder-row={entry.id}
      size="lg"
      onClick={() => openItem(item)}
      leading={<EntryTypeChip entry={entry} live={open} />}
      // Wide enough for the actions to cover the time and nothing before it. In a narrow list a row that has nothing to
      // show there or to keep clear of them gives the room to its name and address.
      meta={<span className={cx("w-24 text-right", !last && !hasState && "hidden @md/list:block")}>{last ? formatRelativeTime(last) : ""}</span>}
      trailingOverlay
      trailing={
        <>
          {isCheckable(entry) && (
            <IconButton
              size="sm"
              icon="plug"
              label="Check if it is up"
              disabled={reachability.checking.has(entry.id)}
              onClick={() => void reachability.check(entry.id)}
            />
          )}
          {entry.entry_type !== "credential" && (
            <IconButton size="sm" icon="playerPlay" label="Open" onClick={() => openItem(item)} />
          )}
          <IconButton size="sm" icon="infoCircle" label="View info" onClick={() => openDashboardForEntry(entry.id)} />
        </>
      }
    >
      <span className="flex min-w-0 items-center gap-3">
        <span className="flex min-w-0 flex-1 flex-col @xl/list:flex-row @xl/list:items-baseline @xl/list:gap-3">
          <span data-cv-folder-name="" className={cx("block truncate", hasFacts && "@xl/list:w-2/5 @xl/list:shrink-0")} onPointerEnter={titleWhenCut}>
            {entry.name}
          </span>
          {hasFacts && (
            <span className="min-w-0 @xl/list:flex-1">
              <RowFacts {...parts} />
            </span>
          )}
        </span>
        {checkable && (
          <span data-cv-folder-state="" className={cx("shrink-0 @md/list:w-28", hasState ? "flex" : "hidden @md/list:flex")}>
            <RowState item={item} reachability={reachability} />
          </span>
        )}
      </span>
    </ListRow>
  );
}

/** The folder view's recursive entry list (docs/DASHBOARD.md 5). */
export default function FolderEntryList({ items, openIds, lastConnected, reachability }: FolderEntryListProps) {
  if (items.length === 0) {
    return (
      <Card inset="rows">
        <EmptyState compact title="No entries match your search" />
      </Card>
    );
  }
  const checkable = items.some(({ entry }) => isCheckable(entry));
  return (
    <Card inset="rows" data-cv-folder-list="">
      <div className="@container/list">
        <div className="flex flex-col gap-px">
          {items.map((item) => (
            <FolderEntryRow key={item.entry.id} item={item} open={openIds.has(item.entry.id)} lastConnected={lastConnected} reachability={reachability} checkable={checkable} />
          ))}
        </div>
      </div>
    </Card>
  );
}
