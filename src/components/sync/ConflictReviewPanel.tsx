import { useEffect, useMemo, useState } from "react";
import { errorText } from "../../lib/errorText";
import { useSyncStore } from "../../stores/syncStore";
import { orderGroups, rowKeyString } from "../../stores/sync-reducers";
import { toast } from "../common/Toast";
import type { ConflictGroup, SyncRowKey, SyncTable } from "../../types/sync";
import type { EntryMeta } from "../../types/entry";
import { useEntryStore } from "../../stores/entryStore";
import { titleWhenCut } from "../../lib/cutTitle";
import EntryTypeChip from "../entries/EntryTypeChip";
import { Button, Dialog, DialogHeader, EmptyState, IconSlot, ListRow, cx, type EntryChipSize, type IconSource } from "@conduit/design-system";
import ConflictItemView from "./ConflictItemView";
import { conflictItemKey } from "./conflict-logic";
import SyncNoticeList from "./SyncNoticeList";
import { plural } from "./sync-copy";

const REVIEW_TITLE = "Review changes";
const PANEL_WIDTH = 896;
// The scrollbar (8px) always has its place, so nothing moves when a pane starts to scroll. The right space is that much smaller.
const SCROLLS = "overflow-y-auto [scrollbar-gutter:stable]";
const PANE_SIDES = "pl-4 pr-2";

type BulkChoice = "keep-newest-all" | "keep-newest-older-apps";

async function bulkResolve(choice: BulkChoice): Promise<void> {
  try {
    const res = await useSyncStore.getState().resolveGroup({ kind: "bulk", choice });
    toast.success(res.conflictCount === 0 ? "All changes resolved." : `${plural(res.conflictCount, "change")} left to review.`);
  } catch (err) {
    toast.error("Could not resolve", errorText(err, "Try again."));
  }
}

/** Row tables without a chip of their own: folders, and the vault's own facts such as its master password. */
const TABLE_ICON: Readonly<Partial<Record<SyncTable, IconSource>>> = { 2: "folder", 3: "key", 4: "key" };

/** The entry's own chip, as the tree draws it; anything else, or an entry that is gone, gets a plain drawing in the same box. */
function GroupDrawing({ group, entry, size }: { group: ConflictGroup; entry: EntryMeta | undefined; size: EntryChipSize }) {
  if (entry) return <EntryTypeChip entry={entry} size={size} />;
  return (
    <span className={cx("flex shrink-0 items-center justify-center text-ink-muted", size === "md" ? "size-chip-lg" : "size-chip")}>
      <IconSlot icon={TABLE_ICON[group.row.tbl] ?? "file"} />
    </span>
  );
}

function useGroupEntry(group: ConflictGroup): EntryMeta | undefined {
  return useEntryStore((s) => (group.row.tbl === 1 ? s.entries.find((e) => e.id === group.row.rowId) : undefined));
}

function GroupRow({ group, selected, onSelect }: { group: ConflictGroup; selected: boolean; onSelect: () => void }) {
  const entry = useGroupEntry(group);
  return (
    <ListRow
      selected={selected}
      onClick={onSelect}
      leading={<GroupDrawing group={group} entry={entry} size="sm" />}
      meta={group.snoozed ? <IconSlot icon="clock" /> : group.items.length}
    >
      <span className="block truncate" onPointerEnter={titleWhenCut}>
        {group.title}
      </span>
    </ListRow>
  );
}

function GroupList({ groups, selected, onSelect }: { groups: readonly ConflictGroup[]; selected: string | null; onSelect: (key: string) => void }) {
  return (
    <div className={cx("w-60 shrink-0 space-y-0.5 border-r border-hairline py-2 pl-2", SCROLLS)}>
      {groups.map((g) => {
        const key = rowKeyString(g.row);
        return <GroupRow key={key} group={g} selected={selected === key} onSelect={() => onSelect(key)} />;
      })}
    </div>
  );
}

function GroupDetail({ group }: { group: ConflictGroup }) {
  const entry = useGroupEntry(group);
  return (
    <div>
      <div className="flex items-start gap-2.5">
        <GroupDrawing group={group} entry={entry} size="md" />
        <div className="min-w-0 pt-0.5">
          <h3 className="text-heading font-semibold text-pretty text-ink wrap-break-word">{group.title}</h3>
          {group.snoozed && <p className="mt-0.5 text-meta text-ink-muted">Snoozed on this device. The newest version is in use.</p>}
        </div>
      </div>
      <div className="mt-1 divide-y divide-hairline *:py-4">
        {group.items.map((item) => (
          <ConflictItemView key={conflictItemKey(item)} item={item} title={group.title} />
        ))}
      </div>
    </div>
  );
}

function pickInitial(groups: readonly ConflictGroup[], row: SyncRowKey | null): string | null {
  if (row) return rowKeyString(row);
  return groups[0] ? rowKeyString(groups[0].row) : null;
}

/** 7.2 Review panel: groups by item, each field with its versions, bulk "Keep newest". */
export default function ConflictReviewPanel({ initialRow }: { initialRow: SyncRowKey | null }) {
  const rawGroups = useSyncStore((s) => s.conflicts);
  const groups = useMemo(() => orderGroups(rawGroups), [rawGroups]);
  const [selected, setSelected] = useState<string | null>(() => pickInitial(groups, initialRow));
  const current = groups.find((g) => rowKeyString(g.row) === selected) ?? null;
  const close = () => useSyncStore.getState().closeView();

  useEffect(() => {
    void useSyncStore.getState().loadConflicts();
  }, []);

  // In place, like SyncDialogFrame: SyncLayer's sibling order keeps the timed dialogs above this panel.
  return (
    <Dialog
      open
      title={REVIEW_TITLE}
      icon="alertTriangle"
      tone={groups.length > 0 ? "warn" : undefined}
      width={PANEL_WIDTH}
      layer="sync"
      harnessLabel={REVIEW_TITLE}
      portal={false}
      layout="custom"
      onClose={close}
    >
      {/* One height for every item and for none, so the panel does not jump as changes are resolved. */}
      <div className="flex h-150 min-h-0 flex-col">
        <DialogHeader divided className="[&>h2]:flex-none">
          <span className="flex-1 text-meta text-ink-muted tabular-nums">{plural(groups.length, "item")}</span>
          <Button size="sm" disabled={groups.length === 0} onClick={() => void bulkResolve("keep-newest-all")}>Keep newest for all</Button>
          <Button size="sm" disabled={groups.length === 0} onClick={() => void bulkResolve("keep-newest-older-apps")}>Keep newest for older-app changes</Button>
        </DialogHeader>
        <div className={cx("max-h-44 shrink-0 pb-3 empty:hidden", SCROLLS, PANE_SIDES)}>
          <SyncNoticeList />
        </div>
        {groups.length === 0 ? (
          <div className="flex flex-1 flex-col justify-center border-t border-hairline">
            <EmptyState icon="circleCheck" title="Nothing to review" description="Every device agrees." />
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 border-t border-hairline">
            <GroupList groups={groups} selected={selected} onSelect={setSelected} />
            <div className={cx("min-w-0 flex-1 pt-4", SCROLLS, PANE_SIDES)}>
              {current ? <GroupDetail group={current} /> : <p className="text-body text-ink-muted">This item was resolved, maybe on another device. Pick another item.</p>}
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
