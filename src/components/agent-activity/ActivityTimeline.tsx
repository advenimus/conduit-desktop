import type { ActivityRecord } from "../../types/agentActivity";
import { ListRow, SectionHeader, StatusText, cx } from "@conduit/design-system";
import { titleWhenCut } from "../../lib/cutTitle";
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
  const { label, tone, icon } = OUTCOMES[record.outcome];
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <StatusText tone={tone} icon={icon}>
        {label}
      </StatusText>
      {record.was_asked && <span className="truncate text-meta text-ink-muted">asked</span>}
    </span>
  );
}

// Columns leave in this order as the list narrows: the vault, then the agent, then what was sent (it
// wraps out of sight). Who acted says more than the vault, which is often the same in every row and stands
// in the filter and in the details. Under 448px each action takes two lines instead. The agent stays
// in the row for screen readers, and the live suites read it there; the vault does while there is a column beside it.
const ROW_GRID = cx(
  "grid w-full grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-x-3",
  "@md:grid-cols-[5.5rem_7.5rem_minmax(0,1fr)]",
  "@2xl:grid-cols-[5.5rem_7.5rem_minmax(0,1fr)_11rem]",
  "@4xl:grid-cols-[5.5rem_7.5rem_minmax(0,1fr)_9rem_13rem]",
);
/** 8px wider than the column on each side, so the words of a row start where the page's title does. */
const LIST_BOX = "@container -mx-2";
const UNDER_ACTION = "@max-md:row-start-2";
const ACTION_PLACE = "@max-md:col-span-2 @max-md:row-start-1";
const VAULT_PLACE = "hidden @2xl:block @2xl:sr-only @4xl:not-sr-only @4xl:min-w-0";
const AGENT_PLACE = "sr-only @2xl:not-sr-only @2xl:min-w-0";

function Row({ record, selected, onSelect }: { record: ActivityRecord; selected: boolean; onSelect: () => void }) {
  return (
    <li>
      <ListRow size="lg" selected={selected} data-cv-activity-row="" aria-current={selected ? "true" : undefined} onClick={onSelect}>
        <span className={cx(ROW_GRID, "font-normal")}>
          <span className={cx("whitespace-nowrap text-meta text-ink-muted tabular-nums", UNDER_ACTION)}>{timeLabel(record.at)}</span>
          <span className={cx("min-w-0", UNDER_ACTION)}>
            <Outcome record={record} />
          </span>
          {/* What was sent needs 128px beside the words, or all of it: with less it moves to a second line, which this one hides. */}
          <span className={cx("flex h-lh min-w-0 flex-wrap items-baseline gap-x-1.5 overflow-hidden text-body", ACTION_PLACE)}>
            <span className="max-w-full truncate text-ink" onPointerEnter={titleWhenCut}>
              {actionLabel(record.tool)}
              {record.asset?.name && (
                <span className="text-ink-secondary">
                  {" on "}
                  {record.asset.name}
                </span>
              )}
            </span>
            {record.summary && (
              <span className="min-w-0 max-w-max grow basis-32 truncate font-mono text-meta text-ink-muted" onPointerEnter={titleWhenCut}>
                {record.summary}
              </span>
            )}
          </span>
          <span className={VAULT_PLACE}>
            <span className="block truncate text-meta text-ink-secondary" onPointerEnter={titleWhenCut}>
              {record.vault?.name ?? "No vault open"}
            </span>
          </span>
          <span data-cv-activity-agent="" className={AGENT_PLACE}>
            <span className="block truncate text-meta text-ink-secondary" onPointerEnter={titleWhenCut}>
              {whoLabel(record)}
            </span>
          </span>
        </span>
      </ListRow>
    </li>
  );
}

/** The names of the columns. They stand over the list and not in it, so they stay when it scrolls. Two-line rows have none to see. */
export function ActivityHeads() {
  return (
    <div className={LIST_BOX}>
      <div className={cx(ROW_GRID, "h-9 px-2 text-meta text-ink-muted @max-md:sr-only")}>
        <span>Time</span>
        <span>Outcome</span>
        <span>Action</span>
        <span className={VAULT_PLACE}>Vault</span>
        <span className={AGENT_PLACE}>Agent</span>
      </div>
    </div>
  );
}

/** The log newest first, one run per day, each row one action. */
export function ActivityTimeline({ items, selectedId, onSelect }: TimelineProps) {
  const now = Date.now();
  return (
    <div data-cv-activity-timeline="" className={LIST_BOX}>
      {groupByDay(items).map((group) => (
        <section key={group.day} aria-label={dayLabel(group.day, now)} className="pt-4">
          <SectionHeader on="rows" title={dayLabel(group.day, now)} count={group.items.length} spacing="sm" />
          <ul>
            {group.items.map((record) => (
              <Row key={record.id} record={record} selected={record.id === selectedId} onSelect={() => onSelect(record)} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
