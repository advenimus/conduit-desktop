import { useCallback, useId, useState } from "react";
import { dashboardApi } from "../../../lib/dashboardApi";
import { DASHBOARD_CHANNELS, HISTORY_ENTRY_DEFAULT, type ConnectionHistoryEvent } from "../../../types/dashboard";
import { EmptyState, IconSlot, ListRow, SectionHeader, Tray, TraySheet } from "@conduit/design-system";
import { OUTCOME_LOOK, historyMeta } from "./historyFormat";
import { useSessionReload } from "./useSessionReload";

/** When, then how long; a narrow column breaks only between the two. */
function HistoryTime({ event }: { event: ConnectionHistoryEvent }) {
  const [when, duration] = historyMeta(event).split(" · ");
  return (
    <span data-cv-history-time="" className="block tabular-nums">
      <span className="whitespace-nowrap">{when}</span>
      {duration && (
        <>
          {" · "}
          <span className="whitespace-nowrap">{duration}</span>
        </>
      )}
    </span>
  );
}

/** "Recent connections" on the entry info tab (docs/DASHBOARD.md 6.2). */
export default function ConnectionHistorySection({ entryId }: { entryId: string }) {
  const titleId = useId();
  const [events, setEvents] = useState<readonly ConnectionHistoryEvent[] | null>(null);

  const load = useCallback(() => {
    dashboardApi
      .historyForEntry({ entryId, limit: HISTORY_ENTRY_DEFAULT })
      .then(setEvents)
      .catch((err: unknown) => {
        console.warn(`${DASHBOARD_CHANNELS.historyForEntry} failed`, err);
        setEvents([]);
      });
  }, [entryId]);

  useSessionReload(load, entryId);

  return (
    <section className="mt-6" data-cv-entry-history="" aria-labelledby={titleId}>
      <Tray>
        <SectionHeader on="tray" titleId={titleId} title="Recent connections" description="From this device only" />
        {events !== null && (
          // Rows of two lines bring the 12px the title has too.
          <TraySheet inset="none">
            {events.length === 0 ? (
              <EmptyState compact flush title="No connections from this device yet" className="mx-3 my-1" />
            ) : (
              <div className="py-1">
                {events.map((event) => {
                  const look = OUTCOME_LOOK[event.outcome];
                  return (
                    // The label wraps in a narrow column instead of being cut, so the row is as tall as its words.
                    <ListRow key={event.id} wideInset leading={<IconSlot icon={look.icon} className={look.className} />} detail={<HistoryTime event={event} />}>
                      <span data-cv-history-label="" className="block whitespace-normal">
                        {look.label}
                      </span>
                    </ListRow>
                  );
                })}
              </div>
            )}
          </TraySheet>
        )}
      </Tray>
    </section>
  );
}
