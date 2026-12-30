import { useMemo } from "react";
import { Button, Callout, cx } from "@conduit/design-system";
import { useSyncStore } from "../../stores/syncStore";
import { groupsForRow } from "../../stores/sync-reducers";
import type { FieldConflict } from "../../types/sync";
import ConflictFieldRow from "./ConflictFieldRow";

// The page's own sides (PAGE_X), less the 8px the scrollbar always has at the right, so the notice ends where the head's buttons do.
const PAGE_SIDES = "pl-4 pr-2 @xl:pl-6 @xl:pr-4 [scrollbar-gutter:stable]";

interface EntryConflictInlineProps {
  entryId: string;
  /** Editor: list the fields only; saving an edited field resolves it. */
  mode: "detail" | "editor";
}

function fieldsOf(items: ReturnType<typeof groupsForRow>): FieldConflict[] {
  return items.flatMap((g) =>
    g.items.flatMap((item) => (item.kind === "field" ? [item.field] : item.kind === "appearance" ? [...item.fields] : [])),
  );
}

/** Conflicted fields of one entry, shown in the entry detail and the editor (7.2). */
export default function EntryConflictInline({ entryId, mode }: EntryConflictInlineProps) {
  const conflicts = useSyncStore((s) => s.conflicts);
  const groups = useMemo(() => groupsForRow(conflicts, { tbl: 1, rowId: entryId }), [conflicts, entryId]);
  if (groups.length === 0) return null;
  const fields = fieldsOf(groups);
  const title = groups[0]?.title ?? "";
  const openReview = () => useSyncStore.getState().openView({ kind: "review", row: { tbl: 1, rowId: entryId } });

  if (mode === "editor") {
    const names = fields.map((f) => f.label).join(", ");
    return (
      // A line of its own under it: the editor's pages drop theirs while this shows.
      <div className="border-b border-hairline px-4 pb-3">
        <Callout wide tone="warning" actions={<Button size="sm" onClick={openReview}>Review</Button>}>
          {names ? `Other devices saved different values for: ${names}.` : "Other devices changed this item."} Fields you change here replace the other versions.
        </Callout>
      </div>
    );
  }

  return (
    <div className={cx("max-h-1/2 shrink-0 overflow-y-auto border-b border-hairline py-4", PAGE_SIDES)}>
      <Callout
        wide
        tone="warning"
        title="Your devices saved different versions"
        actions={<Button size="sm" onClick={openReview}>Open review</Button>}
        details={
          fields.length > 0 && (
            <div className="mx-2 divide-y divide-hairline *:py-3 *:first:pt-2 *:last:pb-2">
              {fields.map((f) => (
                <ConflictFieldRow key={`${f.key.rowId}:${f.key.reg}`} field={f} itemTitle={title} compact />
              ))}
            </div>
          )
        }
      >
        {fields.length === 0 ? "Other devices changed this item in different ways. Open the review to decide." : undefined}
      </Callout>
    </div>
  );
}
