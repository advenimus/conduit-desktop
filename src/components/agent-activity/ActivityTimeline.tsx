import { useMemo } from "react";
import type { ActivityRecord } from "../../types/agentActivity";
import { useEntryStore } from "../../stores/entryStore";
import { SectionHeader, cx } from "../ui";
import { COLOR_TRANSITION } from "../ui/cx";
import { OUTCOMES, actionLabel, agentLabel, chatLabel, dayLabel, groupByDay, timeLabel } from "./activityLabels";

interface TimelineProps {
  readonly items: readonly ActivityRecord[];
  readonly selectedId: string | null;
  readonly onSelect: (record: ActivityRecord) => void;
}

/** Who acted: the chat when a chat did, else the agent. */
function whoLabel(record: ActivityRecord): string {
  const chat = chatLabel(record);
  return chat ? `${record.agent.name ?? "Agent"} in ${chat}` : agentLabel(record);
}

export function Outcome({ record }: { record: Pick<ActivityRecord, "outcome" | "was_asked"> }) {
  const outcome = OUTCOMES[record.outcome];
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span aria-hidden className={cx("size-2 shrink-0 rounded-full bg-current", outcome.tone)} />
      <span className={cx("truncate", outcome.tone)}>{outcome.label}</span>
      {record.was_asked && <span className="truncate text-ink-muted">asked</span>}
    </span>
  );
}

// The vault column shows only when the list is wide enough; the asset is named in the action either way.
const ROW_GRID =
  "grid grid-cols-[6rem_7.5rem_minmax(0,3fr)_minmax(0,2fr)] @3xl:grid-cols-[6rem_7.5rem_minmax(0,5fr)_minmax(0,2fr)_minmax(0,3fr)] items-center gap-3";
const VAULT_CELL = "hidden truncate @3xl:block";

function Row({ record, selected, onSelect, nameIsMachine }: { record: ActivityRecord; selected: boolean; onSelect: () => void; nameIsMachine: boolean }) {
  return (
    <li>
      <button
        type="button"
        data-cv-activity-row=""
        aria-current={selected ? "true" : undefined}
        onClick={onSelect}
        className={cx(
          ROW_GRID,
          "h-row-lg w-full rounded-md px-2 text-left text-meta focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-(--c-focus)",
          COLOR_TRANSITION,
          selected ? "bg-selected" : "hover:bg-hover",
        )}
      >
        <span className="whitespace-nowrap text-ink-muted tabular-nums">{timeLabel(record.at)}</span>
        <Outcome record={record} />
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate text-body text-ink">
            {actionLabel(record.tool)}
            {record.asset?.name && (
              <span className="text-ink-secondary">
                {" on "}
                <span className={nameIsMachine ? "font-mono text-meta" : undefined}>{record.asset.name}</span>
              </span>
            )}
          </span>
          {record.summary && <span className="min-w-0 shrink-[2] truncate font-mono text-meta text-ink-muted">{record.summary}</span>}
        </span>
        <span className={cx(VAULT_CELL, "text-ink-secondary")}>{record.vault?.name ?? "No vault open"}</span>
        <span data-cv-activity-agent="" className="truncate text-ink-secondary">
          {whoLabel(record)}
        </span>
      </button>
    </li>
  );
}

/** The log newest first, one run per day, each row one action. */
export function ActivityTimeline({ items, selectedId, onSelect }: TimelineProps) {
  const now = Date.now();
  // Mono is for machine names: an action on a knowledge article names the article, which is prose.
  const hiddenEntries = useEntryStore((s) => s.hiddenEntries);
  const articleIds = useMemo(() => new Set(hiddenEntries.filter((e) => e.entry_type === "document").map((e) => e.id)), [hiddenEntries]);
  return (
    <div data-cv-activity-timeline="" className="@container">
      <div className={cx(ROW_GRID, "sticky top-0 z-(--c-z-sticky) h-8 border-b border-divider bg-editor px-2 text-meta text-ink-muted")}>
        <span>Time</span>
        <span>Outcome</span>
        <span>Action</span>
        <span className={VAULT_CELL}>Vault</span>
        <span>Agent</span>
      </div>
      {groupByDay(items).map((group) => (
        <section key={group.day} aria-label={dayLabel(group.day, now)} className="pt-4">
          <SectionHeader
            title={dayLabel(group.day, now)}
            actions={<span className="text-meta text-ink-muted tabular-nums">{group.items.length}</span>}
            spacing="sm"
            className="px-2"
          />
          <ul>
            {group.items.map((record) => (
              <Row
                key={record.id}
                record={record}
                selected={record.id === selectedId}
                onSelect={() => onSelect(record)}
                nameIsMachine={!(record.asset?.id && articleIds.has(record.asset.id))}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
