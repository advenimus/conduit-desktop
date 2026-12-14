import { useEffect, useMemo, useState } from "react";
import { invoke } from "../../lib/electron";
import { showChat } from "../../lib/showChat";
import { openDashboardForEntry } from "../../lib/openDashboard";
import { toast } from "../common/Toast";
import { Button, Callout, EmptyState, Spinner } from "../ui";
import type { ActivityRecord, AgentActivityResponse } from "../../types/agentActivity";
import { ActivityDetail } from "./ActivityDetail";
import { ActivityFilters, NO_FILTERS, isFiltered, queryOf, type Filters } from "./ActivityFilters";
import { ActivityTimeline } from "./ActivityTimeline";
import { chatLabel } from "./activityLabels";
import { useAgentActivity } from "./useAgentActivity";

const SEARCH_WAIT_MS = 200;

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
          Agent activity can't be saved on this computer because its secure storage isn't available. It shows here until
          Conduit quits.
        </Callout>
      )}
      {data.status === "unreadable" && (
        <Callout tone="warning">
          <p>Agent activity saved earlier can't be read on this computer, so it is kept as it is. New activity shows here until Conduit quits.</p>
          <Button className="mt-2" onClick={onStartOver}>
            Delete it and start a new log
          </Button>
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

/** Every action AI agents and paired phones took with Conduit's tools on this computer (docs/FEATURES.md, Agent activity). */
export default function AgentActivityView() {
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [selected, setSelected] = useState<ActivityRecord | null>(null);
  const search = useSettled(filters.search, SEARCH_WAIT_MS);
  const query = useMemo(() => queryOf({ ...filters, search }), [filters, search]);
  const { data, items, loading, error, hasMore, showOlder } = useAgentActivity(query);
  const page = data?.page;

  const startOver = async () => {
    try {
      await invoke("agent_activity_start_over");
      toast.success("Started a new activity log");
      setFilters({ ...filters });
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

  const showChatActivity = (chatId: string) => {
    const label = (selected && chatLabel(selected)) ?? "This chat";
    setFilters({ ...NO_FILTERS, chat: { id: chatId, label } });
  };

  const filtered = isFiltered(filters);
  return (
    <div data-cv-agent-activity="" data-cv-activity-ready={data ? "" : undefined} className="flex h-full min-h-0 flex-1 flex-col bg-editor">
      <header className="flex items-start gap-3 border-b border-divider px-6 py-5">
        <div className="min-w-0 flex-1">
          <h2 className="text-title font-semibold text-ink">Agent activity</h2>
          <p className="text-body text-ink-muted">
            What AI agents and paired phones did with Conduit's tools on this computer. Kept encrypted here for 90 days,
            never synced.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button size="sm" icon="download" disabled={!page || page.total === 0} onClick={() => void exportAs("csv")}>
            Export CSV
          </Button>
          <Button size="sm" disabled={!page || page.total === 0} onClick={() => void exportAs("json")}>
            Export JSON
          </Button>
        </div>
      </header>

      <div className="flex flex-col gap-3 border-b border-divider px-6 py-3">
        {data && <StoreNotices data={data} onStartOver={() => void startOver()} />}
        <ActivityFilters value={filters} onChange={setFilters} page={page} />
        {page && (page.total > 0 || filtered || page.hiddenLocked > 0) && (
          <p className="text-label text-ink-muted" data-cv-activity-count="">
            {filtered ? `${count(page.total, "action matches", "actions match")}` : count(page.total, "action", "actions")}
            {page.hiddenLocked > 0 && `. ${count(page.hiddenLocked, "action", "actions")} in locked vaults hidden until you unlock them`}
            {data && data.skipped > 0 && `. ${count(data.skipped, "saved action", "saved actions")} could not be read`}
          </p>
        )}
      </div>

      <div className={selected ? "grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_22rem]" : "flex min-h-0 flex-1 flex-col"}>
        <div className="min-h-0 overflow-y-auto px-4 pb-6">
          {loading && !data ? (
            <div className="flex justify-center py-12">
              <Spinner text="Loading agent activity" className="text-label text-ink-muted" />
            </div>
          ) : error && !data ? (
            <EmptyState icon="history" title="Agent activity could not be loaded" description={error} action={<Button onClick={() => setFilters({ ...filters })}>Try again</Button>} />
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
                description="When a chat, an agent on this computer or a paired phone uses Conduit's tools, each action shows here as it happens."
              />
            )
          ) : (
            <>
              <ActivityTimeline items={items} selectedId={selected?.id ?? null} onSelect={setSelected} />
              {hasMore && (
                <div className="flex justify-center pt-4">
                  <Button variant="ghost" onClick={showOlder}>
                    Show older
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
        {selected && (
          <ActivityDetail
            record={selected}
            onClose={() => setSelected(null)}
            onOpenChat={showChat}
            onOpenAsset={openDashboardForEntry}
            onShowChat={showChatActivity}
          />
        )}
      </div>
    </div>
  );
}
