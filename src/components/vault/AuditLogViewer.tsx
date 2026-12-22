import { useState, useEffect, useCallback, useRef } from "react";
import { useTeamStore, type AuditLogEntry } from "../../stores/teamStore";
import { Button, Dialog, DialogFooter, DialogHeader, EmptyState, Menu, MenuHeader, MenuItem, MenuSeparator, Popover, SECTION_LABEL_CLASS, SegmentedControl, Spinner, cx } from "../ui";

interface AuditLogViewerProps {
  teamVaultId?: string;
  /** When true, renders just the filter row and the log, without a modal wrapper. */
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

/** The groups people pick most; the rest stay reachable from All through the Event types menu. */
const GROUP_FILTERS = ["Entries", "Folders", "Members", "Vault", "Permissions"] as const;
type GroupFilter = "all" | (typeof GROUP_FILTERS)[number];
const GROUP_OPTIONS = [{ value: "all" as GroupFilter, label: "All" }, ...GROUP_FILTERS.map((g) => ({ value: g as GroupFilter, label: g }))];

const NO_MATCH = "__none__";

/** The actions to ask the log for: undefined means every action, including ones this build has no label for. */
export function auditQueryActions(group: GroupFilter, hidden: readonly string[]): string[] | undefined {
  if (group === "all" && hidden.length === 0) return undefined;
  const scope = group === "all" ? ALL_ACTIONS : (ACTION_CATEGORIES.find((c) => c.group === group)?.actions ?? []);
  const shown = scope.filter((a) => !hidden.includes(a));
  return shown.length > 0 ? shown : [NO_MATCH];
}

/** "accessed vault" already says vault; the type is shown only when the action does not name it. */
export function auditTargetType(actionLabel: string, targetType: string | null | undefined): string | null {
  if (!targetType) return null;
  const type = targetType.replace(/_/g, " ").toLowerCase();
  return actionLabel.toLowerCase().includes(type) ? null : type;
}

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
  const { loadAuditLog, team } = useTeamStore();
  const teamId = team?.id;

  const [loading, setLoading] = useState(true);
  const [group, setGroup] = useState<GroupFilter>("all");
  const [hidden, setHidden] = useState<string[]>([]);
  const [typesOpen, setTypesOpen] = useState(false);
  const typesRef = useRef<HTMLButtonElement>(null);
  const [failed, setFailed] = useState(false);
  const [nextOffset, setNextOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [allEntries, setAllEntries] = useState<AuditLogEntry[]>([]);

  const actions = auditQueryActions(group, hidden);
  const actionsKey = actions?.join(",") ?? "";

  /** Only the answer to the last question counts: the vault or the filter may have changed meanwhile. */
  const lastAsked = useRef(0);

  const loadPage = useCallback(
    async (offset: number) => {
      if (!teamId) return;
      const asked = ++lastAsked.current;
      setLoading(true);
      setFailed(false);
      const page = await loadAuditLog({ teamVaultId, actions, limit: PAGE_SIZE, offset });
      if (asked !== lastAsked.current) return;
      setLoading(false);
      if (!page) {
        setFailed(true);
        return;
      }
      setAllEntries((prev) => {
        if (offset === 0) return page;
        const known = new Set(prev.map((e) => e.id));
        return [...prev, ...page.filter((e) => !known.has(e.id))];
      });
      setNextOffset(offset + PAGE_SIZE);
      setHasMore(page.length >= PAGE_SIZE);
    },
    // actionsKey stands for actions, which is a new array each render.
    [teamId, teamVaultId, actionsKey, loadAuditLog]
  );

  useEffect(() => {
    setAllEntries([]);
    void loadPage(0);
  }, [loadPage]);

  const toggleAction = (action: string) => {
    setHidden((prev) => (prev.includes(action) ? prev.filter((a) => a !== action) : [...prev, action]));
  };

  const clearFilters = () => {
    setGroup("all");
    setHidden([]);
  };

  const filtered = actions !== undefined;
  const menuGroups = group === "all" ? ACTION_CATEGORIES : ACTION_CATEGORIES.filter((c) => c.group === group);
  const scopeActions = menuGroups.flatMap((c) => c.actions);
  const hiddenInScope = scopeActions.filter((a) => hidden.includes(a)).length;
  const dateGroups = groupByDate(allEntries);

  const filterRow = (
    <div className={cx("flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2", embedded && "border-b border-divider")}>
      <SegmentedControl aria-label="Event group" options={GROUP_OPTIONS} value={group} onChange={setGroup} />
      <Button
        ref={typesRef}
        size="sm"
        variant="ghost"
        iconEnd="chevronDown"
        aria-haspopup="menu"
        aria-expanded={typesOpen}
        onClick={() => setTypesOpen((o) => !o)}
      >
        Event types
      </Button>
      {hiddenInScope > 0 && (
        <span className="text-meta tabular-nums text-ink-muted">
          {scopeActions.length - hiddenInScope} of {scopeActions.length}
        </span>
      )}
      <Popover anchorRef={typesRef} open={typesOpen} onClose={() => setTypesOpen(false)} padding={false}>
        <Menu aria-label="Event types" onClose={() => setTypesOpen(false)} className="max-h-96 overflow-y-auto">
          {menuGroups.map((cat, i) => (
            <div key={cat.group} role="group" aria-label={cat.group}>
              {i > 0 && <MenuSeparator />}
              {menuGroups.length > 1 && <MenuHeader>{cat.group}</MenuHeader>}
              {cat.actions.map((action) => (
                <MenuItem key={action} keepOpen checked={!hidden.includes(action)} onSelect={() => toggleAction(action)}>
                  {ACTION_LABELS[action] ?? action}
                </MenuItem>
              ))}
            </div>
          ))}
          {hiddenInScope > 0 && (
            <>
              <MenuSeparator />
              <MenuItem onSelect={() => setHidden((prev) => prev.filter((a) => !scopeActions.includes(a)))}>Show every type</MenuItem>
            </>
          )}
        </Menu>
      </Popover>
      <span className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap text-meta text-ink-muted">
        {loading && <Spinner size={16} />}
        {allEntries.length} event{allEntries.length !== 1 ? "s" : ""}
      </span>
    </div>
  );

  const logPanel = (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3">
      {loading && allEntries.length === 0 && (
        <div className="flex items-center justify-center py-12">
          <Spinner size={24} className="text-ink-muted" />
        </div>
      )}

      {!loading && allEntries.length === 0 && failed && (
        <EmptyState
          icon="history"
          title="Couldn't load the audit log"
          description="Check your connection and try again."
          className="my-4"
          action={<Button size="sm" onClick={() => void loadPage(0)}>Retry</Button>}
        />
      )}

      {!loading && allEntries.length === 0 && !failed && (
        <EmptyState
          icon="history"
          title="No activity"
          className="my-4"
          action={
            filtered ? (
              <Button variant="link" size="sm" onClick={clearFilters}>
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
            {entries.map((entry) => {
              const label = ACTION_LABELS[entry.action] ?? entry.action;
              const type = auditTargetType(label, entry.target_type);
              return (
                <div key={entry.id} className="flex min-h-8 items-center gap-3 rounded-md px-2 py-1 transition-colors hover:bg-hover">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
                    <span className="max-w-48 truncate text-ink">{entry.actor_display_name || entry.actor_email}</span>
                    <span className="text-ink-secondary">{label.toLowerCase()}</span>
                    {entry.target_name && <span className="max-w-48 truncate text-ink">{entry.target_name}</span>}
                    {type && <span className="text-meta text-ink-muted">{type}</span>}
                  </div>

                  <span className="shrink-0 text-meta tabular-nums text-ink-muted">{formatTime(entry.created_at)}</span>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {hasMore && allEntries.length > 0 && (
        <div className="flex flex-col items-center gap-2 pb-4 pt-2">
          {failed && <p className="text-meta text-ink-muted">Couldn't load more. Try again.</p>}
          <Button onClick={() => void loadPage(nextOffset)} disabled={loading} loading={loading} loadingLabel="Loading...">
            Load more
          </Button>
        </div>
      )}

      <p className="py-2 text-center text-meta text-ink-muted">Audit logs are kept for 2 years</p>
    </div>
  );

  if (embedded) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {filterRow}
        {logPanel}
      </div>
    );
  }

  const close = onClose ?? (() => {});
  return (
    <Dialog open title="Audit log" width={900} closeOnEscape={false} onClose={close} layout="custom">
      <DialogHeader description={team?.name ?? undefined} />

      <div className="flex h-dialog-tabbed min-h-0 flex-col border-y border-divider">
        {filterRow}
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
