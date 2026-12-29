import { useState, useEffect, useCallback, useRef } from "react";
import { useTeamStore, type AuditLogEntry } from "../../stores/teamStore";
import { Button, Dialog, DialogFooter, DialogHeader, EmptyState, Menu, MenuHeader, MenuItem, MenuSeparator, Popover, SectionHeader, SegmentedControl, Spinner, cx } from "@conduit/design-system";
import { titleWhenCut } from "../../lib/cutTitle";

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

const KEPT_FOR = "Audit logs are kept for 2 years.";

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

/** Time, who and what, in the same columns in every row, as on the agent activity page. */
function AuditRow({ entry }: { entry: AuditLogEntry }) {
  const label = ACTION_LABELS[entry.action] ?? entry.action;
  const type = auditTargetType(label, entry.target_type);
  return (
    <li className="flex h-row-lg items-center gap-3 px-2">
      <span className="w-22 shrink-0 text-meta whitespace-nowrap text-ink-muted tabular-nums">{formatTime(entry.created_at)}</span>
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="w-1/4 shrink-0 truncate text-ink" onPointerEnter={titleWhenCut}>
          {entry.actor_display_name || entry.actor_email}
        </span>
        <span className="shrink-0 text-ink-secondary">{label.toLowerCase()}</span>
        {entry.target_name && (
          <span className="min-w-0 truncate text-ink" onPointerEnter={titleWhenCut}>
            {entry.target_name}
          </span>
        )}
        {type && <span className="shrink-0 text-meta text-ink-muted">{type}</span>}
      </span>
    </li>
  );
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
    <div className={cx("flex flex-wrap items-center gap-2 border-b border-hairline py-3", embedded ? "px-6" : "px-4")}>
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
    // Rows bring 8px of their own at the sides, so their words start under the filters. The scroll bar's room stays free, so their counts end under the number of events.
    <div className={cx("flex min-h-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable]", embedded ? "pr-2 pl-4" : "pl-2")}>
      {loading && allEntries.length === 0 && (
        <div className="flex flex-1 items-center justify-center">
          <Spinner size={24} className="text-ink-muted" />
        </div>
      )}

      {!loading && allEntries.length === 0 && failed && (
        <EmptyState
          icon="history"
          title="Couldn't load the audit log"
          description="Check your connection and try again."
          className="flex-1 justify-center"
          action={<Button size="sm" onClick={() => void loadPage(0)}>Retry</Button>}
        />
      )}

      {!loading && allEntries.length === 0 && !failed && (
        <EmptyState
          icon="history"
          title="No activity"
          description={KEPT_FOR}
          className="flex-1 justify-center"
          action={
            filtered ? (
              <Button variant="link" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      )}

      {Array.from(dateGroups.entries()).map(([dateKey, entries]) => (
        <div key={dateKey} className="shrink-0 pb-1">
          <div className="sticky top-0 z-(--c-z-sticky) bg-overlay pt-3 pb-1">
            <SectionHeader on="rows" title={formatDate(entries[0].created_at)} count={entries.length} spacing="none" />
          </div>
          <ul>
            {entries.map((entry) => (
              <AuditRow key={entry.id} entry={entry} />
            ))}
          </ul>
        </div>
      ))}

      {hasMore && allEntries.length > 0 && (
        <div className="flex shrink-0 flex-col items-center gap-2 py-3">
          {failed && <p className="text-meta text-ink-muted">Couldn't load more. Try again.</p>}
          <Button onClick={() => void loadPage(nextOffset)} disabled={loading} loading={loading} loadingLabel="Loading...">
            Load more
          </Button>
        </div>
      )}

      {allEntries.length > 0 && <p className="shrink-0 px-2 py-4 text-meta text-ink-muted">{KEPT_FOR}</p>}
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
      <DialogHeader divided description={team?.name ?? undefined} />

      <div className="flex h-dialog-tabbed min-h-0 flex-col border-y border-hairline">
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
