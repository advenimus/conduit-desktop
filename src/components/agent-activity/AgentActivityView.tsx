import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { invoke } from "../../lib/electron";
import { showChat } from "../../lib/showChat";
import { openDashboardForEntry } from "../../lib/openDashboard";
import { toast } from "../common/Toast";
import { BusyState, Button, Callout, EmptyState, PageHeader, cx } from "@conduit/design-system";
import { PAGE_X } from "../dashboard/pageLayout";
import type { ActivityRecord, AgentActivityResponse } from "../../types/agentActivity";
import { ActivityDetail } from "./ActivityDetail";
import { ActivityFilters, NO_FILTERS, isFiltered, queryOf, type Filters } from "./ActivityFilters";
import { ActivityHeads, ActivityTimeline } from "./ActivityTimeline";
import { chatLabel } from "./activityLabels";
import { useAgentActivity, useUnlockedVaults } from "./useAgentActivity";

const SEARCH_WAIT_MS = 200;

/**
 * In a pane under 544px high, such as a small window at 150%, the title and the filters would leave the list no room.
 * There all of it scrolls as one page instead of the list alone, and an open action stays in view beside or over it.
 * What stays in view does so 1px higher: its own line would double the one over the page.
 */
const SHORT = {
  page: "[@container_(max-height:34rem)]:overflow-y-auto [@container_(max-height:34rem)]:[scrollbar-gutter:stable]",
  body: "[@container_(max-height:34rem)]:flex-none [@container_(max-height:34rem)]:grid-rows-[auto]",
  heads: "[@container_(max-height:34rem)]:sticky [@container_(max-height:34rem)]:-top-px [@container_(max-height:34rem)]:z-1",
  list: "[@container_(max-height:34rem)]:overflow-visible [@container_(max-height:34rem)]:pr-4 [@container_(max-height:34rem)_and_(min-width:36rem)]:pr-6",
} as const;

/** PAGE_X for the list: 8px of the right side are the scrollbar's, so the rows end where the filters end. */
const LIST_X = "pl-4 pr-2 [scrollbar-gutter:stable] @xl:pl-6 @xl:pr-4";

function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

function count(n: number, one: string, many: string): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

function StoreNotices({ data, onStartOver }: { data: AgentActivityResponse; onStartOver: () => void }) {
  return (
    <>
      {data.status === "not_saved" && (
        <Callout tone="warning">
          This computer's secure storage is not available, so new activity shows here only until Conduit quits. Activity
          saved earlier is not lost, and opening Conduit again may bring it back.
        </Callout>
      )}
      {data.status === "unreadable" && (
        <Callout
          tone="warning"
          actions={
            <Button size="sm" onClick={onStartOver}>
              Delete it and start a new log
            </Button>
          }
        >
          Activity saved earlier can't be read here, so it is kept as it is. New activity shows until Conduit quits.
        </Callout>
      )}
      {data.breaks > 0 && (
        <Callout tone="danger" data-cv-activity-breaks="">
          {count(data.breaks, "place", "places")} in the saved log where a record was taken out or moved after it was
          written. The records around {data.breaks === 1 ? "it" : "them"} still show.
        </Callout>
      )}
    </>
  );
}

/** Every action AI agents and paired phones took with Conduit's tools on this computer (docs/FEATURES.md, Agent activity). `active`: its tab is the open one of its pane. */
export default function AgentActivityView({ active = true }: { active?: boolean }) {
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  // An action stays open only while the vaults unlocked when it was picked still are.
  const unlocked = useUnlockedVaults();
  const [picked, setPicked] = useState<{ record: ActivityRecord; unlocked: string } | null>(null);
  const selected = picked !== null && picked.unlocked === unlocked ? picked.record : null;
  const setSelected = (record: ActivityRecord | null) => setPicked(record ? { record, unlocked } : null);
  const search = useSettled(filters.search, SEARCH_WAIT_MS);
  const query = useMemo(() => queryOf({ ...filters, search }), [filters, search]);
  const { data, items, loading, error, hasMore, showOlder, reload } = useAgentActivity(query, active);
  const page = data?.page;

  const startOver = async () => {
    try {
      await invoke("agent_activity_start_over");
      toast.success("Started a new activity log");
      reload();
    } catch (err) {
      console.error("[agent-activity] could not start over", err);
      toast.error("Could not start a new activity log");
    }
  };

  const exportAs = async (format: "csv" | "json") => {
    try {
      const written = await invoke<number | null>("agent_activity_export", { format, filter: query });
      if (written !== null) toast.success(`Exported ${count(written, "action", "actions")}`);
    } catch (err) {
      console.error("[agent-activity] could not export", err);
      toast.error("Could not export agent activity");
    }
  };

  const list = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLElement>(null);
  // In a narrow pane the action lies over the list and hides the row that has the keyboard.
  useEffect(() => {
    if (picked && list.current && getComputedStyle(list.current).visibility === "hidden") detail.current?.focus();
  }, [picked]);
  const closeDetail = () => {
    const row = list.current?.querySelector<HTMLElement>("[data-cv-activity-row][aria-current]");
    flushSync(() => setSelected(null));
    row?.focus();
  };

  const showChatActivity = (chatId: string) => {
    const label = (selected && chatLabel(selected)) ?? "This chat";
    setFilters({ ...NO_FILTERS, chat: { id: chatId, label } });
  };

  const filtered = isFiltered(filters);
  return (
    <div data-cv-agent-activity="" data-cv-activity-ready={data ? "" : undefined} className="flex h-full min-h-0 flex-1 flex-col bg-sheet [container-type:size]">
      <div className={cx("flex min-h-0 flex-1 flex-col", SHORT.page)}>
        <div className={cx("shrink-0 pt-5 pb-4", PAGE_X)}>
          <div className="flex max-w-page flex-col gap-4">
            <PageHeader
              title="Agent activity"
              meta={<span className="block text-balance">Kept encrypted on this computer for 90 days, never synced</span>}
              actions={
                <>
                  <Button disabled={!page || page.total === 0} onClick={() => void exportAs("csv")}>
                    Export CSV
                  </Button>
                  <Button disabled={!page || page.total === 0} onClick={() => void exportAs("json")}>
                    Export JSON
                  </Button>
                </>
              }
            />
            {data && <StoreNotices data={data} onStartOver={() => void startOver()} />}
            <div className="flex flex-col gap-3">
              <ActivityFilters value={filters} onChange={setFilters} page={page} />
              {page && (page.total > 0 || filtered || page.hiddenLocked > 0) && (
                <p className="text-meta text-ink-muted tabular-nums" data-cv-activity-count="">
                  {filtered ? `${count(page.total, "action matches", "actions match")}` : count(page.total, "action", "actions")}
                  {page.hiddenLocked > 0 && `. ${count(page.hiddenLocked, "action", "actions")} in locked vaults hidden until you unlock them`}
                  {data && data.skipped > 0 && `. ${count(data.skipped, "saved action", "saved actions")} could not be read`}
                </p>
              )}
            </div>
          </div>
        </div>

        <div className={cx("min-h-0 flex-1", SHORT.body, selected ? "grid grid-cols-[minmax(0,1fr)_24rem] grid-rows-[minmax(0,1fr)] @max-3xl:grid-cols-1" : "flex flex-col")}>
          {/* Under the action that lies over it, the list keeps its place but takes neither the pointer nor the keyboard. */}
          <div ref={list} className={cx("flex min-h-0 flex-1 flex-col", selected && "@max-3xl:invisible @max-3xl:col-start-1 @max-3xl:row-start-1")}>
            <div className={cx("shrink-0 border-b border-hairline bg-sheet", PAGE_X, SHORT.heads)}>
              {items.length > 0 && (
                <div className="max-w-page">
                  <ActivityHeads />
                </div>
              )}
            </div>
            <div className={cx("min-h-0 flex-1 overflow-y-auto pb-6", LIST_X, SHORT.list)}>
              {loading && !data ? (
                <BusyState text="Loading agent activity" />
              ) : error && !data ? (
                <EmptyState icon="history" title="Agent activity could not be loaded" description={error} action={<Button onClick={reload}>Try again</Button>} />
              ) : items.length === 0 ? (
                filtered ? (
                  <EmptyState
                    icon="search"
                    title="No actions match these filters"
                    action={<Button onClick={() => setFilters(NO_FILTERS)}>Clear filters</Button>}
                  />
                ) : (
                  <EmptyState
                    icon="history"
                    title="No agent activity yet"
                    description="Each action a chat, agent or paired phone takes shows here"
                  />
                )
              ) : (
                <div className="max-w-page">
                  <ActivityTimeline items={items} selectedId={selected?.id ?? null} onSelect={setSelected} />
                  {hasMore && (
                    <div className="flex justify-center pt-4">
                      <Button variant="ghost" onClick={showOlder}>
                        Show older
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
          {selected && (
            <ActivityDetail
              ref={detail}
              record={selected}
              onClose={closeDetail}
              onOpenChat={showChat}
              onOpenAsset={openDashboardForEntry}
              onShowChat={showChatActivity}
            />
          )}
        </div>
      </div>
    </div>
  );
}
