import { useState, useEffect, useCallback } from "react";
import { useTeamStore, type AuditLogEntry } from "../../stores/teamStore";
import { Button, Checkbox, Dialog, DialogFooter, DialogHeader, EmptyState, SECTION_LABEL_CLASS, Spinner, cx } from "../ui";

interface AuditLogViewerProps {
  teamVaultId?: string;
  /** When true, renders just the filter sidebar + log body without a modal wrapper. */
  embedded?: boolean;
  onClose?: () => void;
}

const ACTION_LABELS: Record<string, string> = {
  entry_create: "Created entry",
  entry_update: "Updated entry",
  entry_delete: "Deleted entry",
  entry_view: "Viewed entry",
  password_changed: "Password changed",
  password_history_delete: "Deleted password history",
  folder_create: "Created folder",
  folder_update: "Updated folder",
  folder_delete: "Deleted folder",
  member_add: "Added member",
  member_remove: "Removed member",
  member_role_change: "Changed role",
  vault_create: "Created vault",
  vault_delete: "Deleted vault",
  vault_access: "Accessed vault",
  permission_grant: "Granted permission",
  permission_revoke: "Revoked permission",
  invitation_sent: "Sent invitation",
  invitation_accepted: "Accepted invitation",
  invitation_declined: "Declined invitation",
  agent_trust_allowed: "Allowed agent trust",
  agent_trust_blocked: "Blocked agent trust",
  vault_trust_granted: "Trusted vault for agents",
  vault_trust_removed: "Stopped trusting vault",
  agent_memory_allowed: "Let agents save team memories",
  agent_memory_blocked: "Stopped agents saving team memories",
};

const ACTION_CATEGORIES = [
  { group: "Entries", actions: ["entry_create", "entry_update", "entry_delete", "entry_view", "password_changed", "password_history_delete"] },
  { group: "Folders", actions: ["folder_create", "folder_update", "folder_delete"] },
  { group: "Members", actions: ["member_add", "member_remove", "member_role_change"] },
  { group: "Vault", actions: ["vault_create", "vault_delete", "vault_access"] },
  { group: "Permissions", actions: ["permission_grant", "permission_revoke"] },
  { group: "Invitations", actions: ["invitation_sent", "invitation_accepted", "invitation_declined"] },
  { group: "Agent trust", actions: ["agent_trust_allowed", "agent_trust_blocked", "vault_trust_granted", "vault_trust_removed"] },
  { group: "Agent memory", actions: ["agent_memory_allowed", "agent_memory_blocked"] },
];

const ALL_ACTIONS = ACTION_CATEGORIES.flatMap((c) => c.actions);

const PAGE_SIZE = 50;

function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const isYesterday = d.toDateString() === yesterday.toDateString();

  if (isToday) return "Today";
  if (isYesterday) return "Yesterday";
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function groupByDate(entries: AuditLogEntry[]): Map<string, AuditLogEntry[]> {
  const groups = new Map<string, AuditLogEntry[]>();
  for (const entry of entries) {
    const dateKey = new Date(entry.created_at).toDateString();
    const existing = groups.get(dateKey) ?? [];
    existing.push(entry);
    groups.set(dateKey, existing);
  }
  return groups;
}

export default function AuditLogViewer({ teamVaultId, embedded, onClose }: AuditLogViewerProps) {
  const { auditLog, loadAuditLog, team } = useTeamStore();

  const [loading, setLoading] = useState(true);
  const [filterActions, setFilterActions] = useState<string[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [allEntries, setAllEntries] = useState<AuditLogEntry[]>([]);

  const fetchLogs = useCallback(
    async (append = false) => {
      if (!team) return;
      setLoading(true);
      try {
        await loadAuditLog({
          teamVaultId,
          actions: filterActions.length > 0 ? filterActions : undefined,
          limit: PAGE_SIZE,
          offset: append ? offset : 0,
        });
        if (!append) setOffset(0);
      } finally {
        setLoading(false);
      }
    },
    [team, teamVaultId, filterActions, offset, loadAuditLog]
  );

  useEffect(() => {
    setAllEntries([]);
    fetchLogs();
  }, [filterActions, teamVaultId]);

  useEffect(() => {
    if (auditLog.length === 0) return;
    setAllEntries((prev) => {
      if (offset === 0) {
        return auditLog;
      }
      const existingIds = new Set(prev.map((e) => e.id));
      const newEntries = auditLog.filter((e) => !existingIds.has(e.id));
      return [...prev, ...newEntries];
    });
    setHasMore(auditLog.length >= PAGE_SIZE);
  }, [auditLog]);

  const handleLoadMore = async () => {
    const newOffset = offset + PAGE_SIZE;
    setOffset(newOffset);
    setLoading(true);
    try {
      await loadAuditLog({
        teamVaultId,
        actions: filterActions.length > 0 ? filterActions : undefined,
        limit: PAGE_SIZE,
        offset: newOffset,
      });
    } finally {
      setLoading(false);
    }
  };

  const toggleAction = (action: string) => {
    setFilterActions((prev) =>
      prev.includes(action) ? prev.filter((a) => a !== action) : [...prev, action]
    );
  };

  const allSelected = filterActions.length === 0;

  const toggleAll = () => {
    if (allSelected) {
      // Deselect all — pass a sentinel so the API query matches nothing
      setFilterActions(["__none__"]);
    } else {
      // Select all — empty array means no filter (show everything)
      setFilterActions([]);
    }
  };

  const selectAll = () => {
    setFilterActions([]);
  };

  const activeCountForCategory = (actions: string[]) => {
    if (filterActions.length === 0) return actions.length; // all shown
    return actions.filter((a) => filterActions.includes(a)).length;
  };

  const dateGroups = groupByDate(allEntries);

  const pickAction = (action: string) => {
    if (filterActions.length === 0) {
      setFilterActions(ALL_ACTIONS.filter((a) => a !== action));
    } else if (filterActions.includes("__none__")) {
      setFilterActions([action]);
    } else {
      toggleAction(action);
    }
  };

  const filterSidebar = (
    <div className={cx(embedded ? "w-44" : "w-56", "shrink-0 overflow-y-auto border-r border-divider p-3")}>
      <div className="mb-3 flex h-6 items-center justify-between gap-2">
        <Checkbox checked={allSelected} onChange={toggleAll}>
          All events
        </Checkbox>
        {filterActions.length > 0 && (
          <Button variant="link" size="sm" onClick={selectAll}>
            Clear
          </Button>
        )}
      </div>

      <div className="space-y-4">
        {ACTION_CATEGORIES.map((cat) => {
          const activeCount = activeCountForCategory(cat.actions);
          const totalCount = cat.actions.length;

          return (
            <div key={cat.group}>
              <div className="mb-1 flex items-center gap-2">
                <span className={SECTION_LABEL_CLASS}>{cat.group}</span>
                {filterActions.length > 0 && activeCount > 0 && (
                  <span className="ml-auto text-meta tabular-nums text-ink-muted">
                    {activeCount}/{totalCount}
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-1">
                {cat.actions.map((action) => (
                  <Checkbox
                    key={action}
                    checked={filterActions.length === 0 || filterActions.includes(action)}
                    onChange={() => pickAction(action)}
                  >
                    {ACTION_LABELS[action] ?? action}
                  </Checkbox>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  const logPanel = (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-part-title items-center justify-between border-b border-divider px-4">
        <span className="text-meta text-ink-muted">
          Showing {allEntries.length} event{allEntries.length !== 1 ? "s" : ""}
        </span>
        {loading && <Spinner size={16} className="text-ink-muted" />}
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-3">
        {loading && allEntries.length === 0 && (
          <div className="flex items-center justify-center py-12">
            <Spinner size={24} className="text-ink-muted" />
          </div>
        )}

        {!loading && allEntries.length === 0 && (
          <EmptyState
            icon="history"
            title="No activity"
            className="my-4"
            action={
              filterActions.length > 0 ? (
                <Button variant="link" size="sm" onClick={selectAll}>
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        )}

        {Array.from(dateGroups.entries()).map(([dateKey, entries], i) => (
          <div key={dateKey} className="mb-4">
            <p className={cx("sticky top-0 z-(--c-z-sticky) bg-overlay py-1", SECTION_LABEL_CLASS, i === 0 && "pt-3")}>
              {formatDate(entries[0].created_at)}
            </p>
            <div>
              {entries.map((entry) => (
                <div key={entry.id} className="flex min-h-8 items-center gap-3 rounded-md px-2 py-1 transition-colors hover:bg-hover">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
                    <span className="max-w-48 truncate text-ink">{entry.actor_display_name || entry.actor_email}</span>
                    <span className="text-ink-secondary">{(ACTION_LABELS[entry.action] ?? entry.action).toLowerCase()}</span>
                    {entry.target_name && <span className="max-w-48 truncate text-ink">{entry.target_name}</span>}
                    {entry.target_type && <span className="font-mono text-meta text-ink-muted">{entry.target_type}</span>}
                  </div>

                  <span className="shrink-0 text-meta tabular-nums text-ink-muted">{formatTime(entry.created_at)}</span>
                </div>
              ))}
            </div>
          </div>
        ))}

        {hasMore && allEntries.length > 0 && (
          <div className="flex justify-center pb-4 pt-2">
            <Button onClick={handleLoadMore} disabled={loading} loading={loading} loadingLabel="Loading...">
              Load more
            </Button>
          </div>
        )}

        <p className="py-2 text-center text-meta text-ink-muted">Audit logs are kept for 2 years.</p>
      </div>
    </div>
  );

  if (embedded) {
    return (
      <div className="flex min-h-0 flex-1">
        {filterSidebar}
        {logPanel}
      </div>
    );
  }

  const close = onClose ?? (() => {});
  return (
    <Dialog open title="Audit log" width={900} closeOnEscape={false} onClose={close} layout="custom">
      <DialogHeader description={team?.name ?? undefined} />

      <div className="flex min-h-0 flex-1 border-y border-divider">
        {filterSidebar}
        {logPanel}
      </div>

      <DialogFooter divided>
        <Button variant="primary" onClick={close}>
          Done
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
