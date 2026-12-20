import { useState, useEffect, useMemo, useCallback } from "react";
import { invoke } from "../../lib/electron";
import { useTeamStore, type TeamVaultMember, type FolderPermission } from "../../stores/teamStore";
import { useVaultStore } from "../../stores/vaultStore";
import { useAuthStore } from "../../stores/authStore";
import { useEntryStore } from "../../stores/entryStore";
import type { FolderData } from "../../types/entry";
import AuditLogViewer from "./AuditLogViewer";
import { ChevronDownIcon, ChevronRightIcon } from "../../lib/icons";
import { Tag, Button, Callout, Dialog, DialogFooter, DialogHeader, EmptyState, IconButton, NavList, SectionHeader, Select, SettingsRow, Spinner, type NavItem } from "../ui";
import { errorText } from "../../lib/errorText";
import { keyBlocker, useIdentityKeys, type IdentityKeyStatus } from "./identityKeys";

// ---------- Types ----------

interface VaultSettingsDialogProps {
  initialTab?: VaultSettingsTab;
  initialFolderId?: string;
  onClose: () => void;
}

type VaultSettingsTab = "members" | "permissions" | "activity";
type VaultRole = "admin" | "editor" | "viewer";

const ROLE_RANK: Record<VaultRole, number> = { admin: 3, editor: 2, viewer: 1 };

interface FolderTreeNode {
  folder: FolderData;
  children: FolderTreeNode[];
  depth: number;
}

const NAV_ITEMS: ReadonlyArray<NavItem & { id: VaultSettingsTab }> = [
  { id: "members", icon: "users", label: "Members" },
  { id: "permissions", icon: "shieldLock", label: "Permissions" },
  { id: "activity", icon: "history", label: "Activity" },
];

const ROLE_OPTIONS: ReadonlyArray<VaultRole> = ["admin", "editor", "viewer"];

const ROLE_LABEL: Record<string, string> = { admin: "Admin", editor: "Editor", viewer: "Viewer" };

function roleLabel(role: string): string {
  return ROLE_LABEL[role] ?? role;
}

// ---------- Helpers ----------

function buildFolderTree(folders: FolderData[]): FolderTreeNode[] {
  const childrenMap = new Map<string | null, FolderData[]>();
  for (const f of folders) {
    const key = f.parent_id ?? null;
    if (!childrenMap.has(key)) childrenMap.set(key, []);
    childrenMap.get(key)!.push(f);
  }

  function buildLevel(parentId: string | null, depth: number): FolderTreeNode[] {
    const children = childrenMap.get(parentId) ?? [];
    return children
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
      .map((folder) => ({
        folder,
        children: buildLevel(folder.id, depth + 1),
        depth,
      }));
  }

  return buildLevel(null, 0);
}

function flattenTree(nodes: FolderTreeNode[]): FolderTreeNode[] {
  const result: FolderTreeNode[] = [];
  function walk(list: FolderTreeNode[]) {
    for (const node of list) {
      result.push(node);
      walk(node.children);
    }
  }
  walk(nodes);
  return result;
}

/** Return roles at or below the given ceiling role. */
function rolesAtOrBelow(ceiling: VaultRole): VaultRole[] {
  const rank = ROLE_RANK[ceiling];
  return (["admin", "editor", "viewer"] as VaultRole[]).filter(
    (r) => ROLE_RANK[r] <= rank
  );
}

// ---------- Members Tab ----------

function SafetyNumberLine({ status, onTrust }: { status: IdentityKeyStatus | undefined; onTrust?: () => void }) {
  if (!status) return null;
  if (status.state === "none") return <p className="text-meta text-ink-muted">No team access yet</p>;
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-meta text-ink-muted">
      <span>Safety number</span>
      <span className="select-all font-mono text-ink-muted" data-testid="safety-number">{status.fingerprint}</span>
      {status.state === "changed" && <Tag tone="warning">Key changed</Tag>}
      {status.state === "changed" && onTrust && status.fingerprint && (
        <Button size="sm" variant="link" onClick={onTrust}>
          Trust new key
        </Button>
      )}
    </p>
  );
}

function MembersTab({
  teamVaultId,
  vaultMembers,
  isTeamAdmin: hasAdminRole,
  loadVaultMembers,
}: {
  teamVaultId: string;
  vaultMembers: TeamVaultMember[];
  isTeamAdmin: boolean;
  loadVaultMembers: () => Promise<void>;
}) {
  const { members: teamMembers, loadMembers } = useTeamStore();
  const { user } = useAuthStore();
  const [error, setError] = useState<string | null>(null);
  const [addingMember, setAddingMember] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [selectedRole, setSelectedRole] = useState<VaultRole>("editor");
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [showRotateConfirm, setShowRotateConfirm] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [trusting, setTrusting] = useState<{ userId: string; name: string; fingerprint: string } | null>(null);
  const { team } = useTeamStore();
  const [available, setAvailable] = useState<boolean | null>(null);
  const isTeamAdmin = hasAdminRole && available === true;

  useEffect(() => {
    if (!hasAdminRole) return;
    let current = true;
    void invoke<boolean>("team_vault_admin_enabled").catch(() => false).then((enabled) => {
      if (current) setAvailable(enabled === true);
    });
    return () => { current = false; };
  }, [hasAdminRole, teamVaultId]);

  useEffect(() => {
    loadMembers();
  }, []);

  const keyUserIds = useMemo(
    () => [...new Set([...vaultMembers.map((m) => m.user_id), ...teamMembers.map((m) => m.user_id)])].sort(),
    [vaultMembers, teamMembers],
  );
  const { statuses, waiting, reload: reloadKeys } = useIdentityKeys(keyUserIds, teamVaultId, isTeamAdmin);

  const addMember = async (userId: string, role: VaultRole, loadingKey: string) => {
    if (!teamVaultId) return false;
    setActionLoading(loadingKey);
    setError(null);
    try {
      await invoke("team_vault_add_member", {
        teamVaultId,
        userId,
        role,
        fingerprint: statuses.get(userId)?.fingerprint ?? undefined,
      });
      await loadVaultMembers();
      await reloadKeys();
      return true;
    } catch (err) {
      setError(errorText(err, "Failed to add member"));
      return false;
    } finally {
      setActionLoading(null);
    }
  };

  const handleAddMember = async () => {
    if (!selectedUserId) return;
    if (await addMember(selectedUserId, selectedRole, "add")) {
      setAddingMember(false);
      setSelectedUserId("");
      setSelectedRole("editor");
    }
  };

  const handleTrustKey = async () => {
    if (!trusting) return;
    setActionLoading(`trust:${trusting.userId}`);
    setError(null);
    try {
      await invoke("team_identity_trust_key", { teamId: team?.id, userId: trusting.userId, fingerprint: trusting.fingerprint });
      setTrusting(null);
      await reloadKeys();
    } catch (err) {
      setError(errorText(err, "Couldn't trust the new key"));
    } finally {
      setActionLoading(null);
    }
  };

  const askTrust = (userId: string, name: string) => {
    const fingerprint = statuses.get(userId)?.fingerprint;
    if (fingerprint) setTrusting({ userId, name, fingerprint });
  };

  const handleRemoveMember = async (userId: string) => {
    if (!teamVaultId) return;
    setActionLoading(userId);
    setError(null);
    try {
      await invoke("team_vault_remove_member", { teamVaultId, userId });
      setRemovingId(null);
      await loadVaultMembers();
    } catch (err) {
      setError(errorText(err, "Failed to remove member"));
    } finally {
      setActionLoading(null);
    }
  };

  const handleUpdateRole = async (userId: string, role: string) => {
    if (!teamVaultId) return;
    setActionLoading(userId);
    setError(null);
    try {
      await invoke("team_vault_update_member_role", { teamVaultId, userId, role });
      await loadVaultMembers();
    } catch (err) {
      setError(errorText(err, "Failed to update role"));
    } finally {
      setActionLoading(null);
    }
  };

  const handleRotateKey = async () => {
    if (!teamVaultId) return;
    setActionLoading("rotate");
    setError(null);
    try {
      await invoke("team_vault_rotate_key", { teamVaultId });
      setShowRotateConfirm(false);
    } catch (err) {
      setError(errorText(err, "Failed to rotate vault key"));
    } finally {
      setActionLoading(null);
    }
  };

  const vaultMemberIds = new Set(vaultMembers.map((m) => m.user_id));
  const availableMembers = teamMembers.filter(
    (m) => !vaultMemberIds.has(m.user_id)
  );
  const selectedMember = availableMembers.find((m) => m.user_id === selectedUserId);
  const selectedName = selectedMember?.user_display_name ?? selectedMember?.user_email ?? "This teammate";
  const selectedStatus = selectedUserId ? statuses.get(selectedUserId) : undefined;
  const selectedBlocker = keyBlocker(selectedStatus, selectedName);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {hasAdminRole && available === false && (
        <Callout tone="warning" className="mx-4 mt-3">
          Membership changes and key rotation are temporarily unavailable while the service is being updated.
        </Callout>
      )}
      {error && (
        <Callout tone="danger" className="mx-4 mt-3">
          {error}
        </Callout>
      )}

      {trusting && (
        <Callout tone="warning" title={`Trust ${trusting.name}'s new key?`} className="mx-4 mt-3">
          <p>
            Ask {trusting.name} to read their safety number from Settings &gt; Team. Trust it only if it is{" "}
            <span className="select-all font-mono">{trusting.fingerprint}</span>.
          </p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="primary" onClick={handleTrustKey} loading={actionLoading === `trust:${trusting.userId}`}>
              It matches, trust it
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setTrusting(null)}>
              Cancel
            </Button>
          </div>
        </Callout>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex h-row-lg items-center justify-between gap-2 px-4 pt-2">
          <span className="text-meta text-ink-muted">
            {vaultMembers.length} {vaultMembers.length === 1 ? "member" : "members"}
          </span>
          {isTeamAdmin && !addingMember && (
            <Button size="sm" variant="secondary" icon="plus" onClick={() => setAddingMember(true)}>
              Add team member
            </Button>
          )}
        </div>

        {isTeamAdmin && addingMember && (
          <div className="flex flex-col gap-2 px-4 py-2" data-testid="add-member-form">
            <div className="flex items-center gap-2">
              <Select value={selectedUserId} onChange={(e) => setSelectedUserId(e.target.value)} wrapperClassName="flex-1" aria-label="Team member">
                <option value="">Choose a team member</option>
                {availableMembers.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.user_display_name ?? m.user_email ?? m.user_id}
                  </option>
                ))}
              </Select>
              <div className="w-24 shrink-0">
                <Select value={selectedRole} onChange={(e) => setSelectedRole(e.target.value as VaultRole)} aria-label="Role">
                  {ROLE_OPTIONS.map((r) => (
                    <option key={r} value={r}>
                      {roleLabel(r)}
                    </option>
                  ))}
                </Select>
              </div>
              <Button
                variant="primary"
                onClick={handleAddMember}
                disabled={!selectedUserId || selectedBlocker !== null || !selectedStatus?.fingerprint}
                loading={actionLoading === "add"}
              >
                Add
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setAddingMember(false);
                  setSelectedUserId("");
                }}
              >
                Cancel
              </Button>
            </div>
            {selectedUserId && (
              <div className="text-meta text-ink-muted" data-testid="add-member-key">
                <SafetyNumberLine status={selectedStatus} onTrust={() => askTrust(selectedUserId, selectedName)} />
                {selectedBlocker === null && selectedStatus?.fingerprint && (
                  <p>Ask {selectedName} to read their safety number from Settings &gt; Team. Add them only if it matches.</p>
                )}
                {selectedStatus?.state === "changed" && <p className="text-warning">{selectedBlocker}</p>}
              </div>
            )}
          </div>
        )}

        {vaultMembers.length === 0 ? (
          <EmptyState compact title="No members in this vault" className="px-4 py-3" />
        ) : (
          <div className="divide-y divide-divider">
            {vaultMembers.map((member) => {
              const isSelf = member.user_id === user?.id;
              const isRemoving = removingId === member.user_id;
              const isActionLoading = actionLoading === member.user_id;

              return (
                <div key={member.user_id} className="flex items-center gap-3 px-4 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body text-ink">
                      {member.user_display_name ?? member.user_email ?? "Unknown"}
                      {isSelf && <span className="ml-1 text-meta text-ink-muted">(you)</span>}
                    </p>
                    {member.user_email && member.user_display_name && (
                      <p className="truncate text-meta text-ink-muted">{member.user_email}</p>
                    )}
                    <SafetyNumberLine
                      status={statuses.get(member.user_id)}
                      onTrust={isTeamAdmin && !isSelf ? () => askTrust(member.user_id, member.user_display_name ?? member.user_email ?? "This member") : undefined}
                    />
                  </div>

                  {isRemoving ? (
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-meta text-danger">Remove?</span>
                      <Button size="sm" variant="danger" onClick={() => handleRemoveMember(member.user_id)} loading={isActionLoading}>
                        Yes
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setRemovingId(null)}>
                        No
                      </Button>
                    </div>
                  ) : (
                    <div className="flex shrink-0 items-center gap-2">
                      {isTeamAdmin && !isSelf ? (
                        <div className="w-24 shrink-0">
                          <Select
                            value={member.role}
                            onChange={(e) => handleUpdateRole(member.user_id, e.target.value)}
                            disabled={isActionLoading}
                          >
                            {ROLE_OPTIONS.map((r) => (
                              <option key={r} value={r}>
                                {roleLabel(r)}
                              </option>
                            ))}
                          </Select>
                        </div>
                      ) : (
                        <span className="text-meta text-ink-muted">{roleLabel(member.role)}</span>
                      )}

                      {isTeamAdmin && !isSelf && (
                        <IconButton size="sm" icon="trash" tone="danger" label="Remove member" onClick={() => setRemovingId(member.user_id)} />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {isTeamAdmin && waiting.length > 0 && (
          <section className="px-4 pt-4" data-testid="waiting-admins">
            <SectionHeader
              title="Team admins not in this vault"
              description="Ask each one to read their safety number from Settings > Team. Add them only if it matches the number here."
              spacing="none"
            />
            <div className="divide-y divide-divider">
              {waiting.map((admin) => {
                const status = statuses.get(admin.user_id);
                const blocker = keyBlocker(status, admin.name);
                return (
                  <div key={admin.user_id} className="flex items-center gap-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-body text-ink">{admin.name}</p>
                      <SafetyNumberLine status={status} onTrust={() => askTrust(admin.user_id, admin.name)} />
                    </div>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={blocker !== null || !status?.fingerprint}
                      loading={actionLoading === `admin:${admin.user_id}`}
                      onClick={() => void addMember(admin.user_id, "admin", `admin:${admin.user_id}`)}
                    >
                      Add as admin
                    </Button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {isTeamAdmin && (
          <section className="px-4 pt-4">
            <SectionHeader title="Security" spacing="none" />
            <SettingsRow
              title="Vault key"
              description={showRotateConfirm ? "Replace the vault key for every member?" : "Makes a new key; removed members lose access to new changes"}
              control={
                showRotateConfirm ? (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setShowRotateConfirm(false)}>
                      Cancel
                    </Button>
                    <Button size="sm" variant="primary" onClick={handleRotateKey} loading={actionLoading === "rotate"}>
                      Rotate key
                    </Button>
                  </>
                ) : (
                  <Button size="sm" icon="refresh" onClick={() => setShowRotateConfirm(true)}>
                    Rotate key
                  </Button>
                )
              }
            />
          </section>
        )}
      </div>
    </div>
  );
}

// ---------- Folder Permissions Tab ----------

function FolderPermissionsTab({
  teamVaultId,
  vaultMembers,
  myVaultRole,
  initialFolderId,
}: {
  teamVaultId: string;
  vaultMembers: TeamVaultMember[];
  myVaultRole: VaultRole;
  initialFolderId?: string;
}) {
  const { folders } = useEntryStore();
  const { listFolderPermissions } = useTeamStore();

  const [expandedFolderId, setExpandedFolderId] = useState<string | null>(
    initialFolderId ?? null
  );
  const [folderPerms, setFolderPerms] = useState<Map<string, FolderPermission[]>>(
    new Map()
  );
  const [overrideCounts, setOverrideCounts] = useState<Map<string, number>>(
    new Map()
  );
  const [loadingFolder, setLoadingFolder] = useState<string | null>(null);
  const [addingOverride, setAddingOverride] = useState<string | null>(null);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [selectedRole, setSelectedRole] = useState<VaultRole>("viewer");
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tree = useMemo(() => buildFolderTree(folders), [folders]);
  const flatNodes = useMemo(() => flattenTree(tree), [tree]);

  const allowedRoles = useMemo(() => rolesAtOrBelow(myVaultRole), [myVaultRole]);

  // Load override counts for all folders on mount
  useEffect(() => {
    loadAllOverrideCounts();
  }, [teamVaultId, folders]);

  // Auto-expand initial folder
  useEffect(() => {
    if (initialFolderId) {
      loadFolderPerms(initialFolderId);
    }
  }, [initialFolderId]);

  const loadAllOverrideCounts = async () => {
    const counts = new Map<string, number>();
    for (const node of flatNodes) {
      try {
        const perms = await listFolderPermissions(teamVaultId, node.folder.id);
        counts.set(node.folder.id, perms.length);
      } catch {
        counts.set(node.folder.id, 0);
      }
    }
    setOverrideCounts(counts);
  };

  const loadFolderPerms = async (folderId: string) => {
    setLoadingFolder(folderId);
    try {
      const perms = await listFolderPermissions(teamVaultId, folderId);
      setFolderPerms((prev) => {
        const next = new Map(prev);
        next.set(folderId, perms);
        return next;
      });
      setOverrideCounts((prev) => {
        const next = new Map(prev);
        next.set(folderId, perms.length);
        return next;
      });
    } catch (err) {
      setError(errorText(err, "Failed to load folder permissions"));
    } finally {
      setLoadingFolder(null);
    }
  };

  const toggleFolder = (folderId: string) => {
    if (expandedFolderId === folderId) {
      setExpandedFolderId(null);
      setAddingOverride(null);
    } else {
      setExpandedFolderId(folderId);
      setAddingOverride(null);
      loadFolderPerms(folderId);
    }
  };

  const handleAddOverride = async (folderId: string) => {
    if (!selectedUserId || !teamVaultId) return;
    setActionLoading("add");
    setError(null);
    try {
      await invoke("team_vault_set_folder_permission", {
        vaultId: teamVaultId,
        folderId,
        userId: selectedUserId,
        role: selectedRole,
      });
      setAddingOverride(null);
      setSelectedUserId("");
      setSelectedRole("viewer");
      await loadFolderPerms(folderId);
    } catch (err) {
      setError(errorText(err, "Failed to add permission override"));
    } finally {
      setActionLoading(null);
    }
  };

  const handleRemoveOverride = async (folderId: string, userId: string) => {
    setActionLoading(`remove-${folderId}-${userId}`);
    setError(null);
    try {
      await invoke("team_vault_remove_folder_permission", {
        vaultId: teamVaultId,
        folderId,
        userId,
      });
      await loadFolderPerms(folderId);
    } catch (err) {
      setError(errorText(err, "Failed to remove permission override"));
    } finally {
      setActionLoading(null);
    }
  };

  // Members available for override in a given folder (not already overridden)
  const getAvailableMembersForFolder = (folderId: string) => {
    const existing = folderPerms.get(folderId) ?? [];
    const existingUserIds = new Set(existing.map((p) => p.user_id));
    return vaultMembers.filter((m) => !existingUserIds.has(m.user_id));
  };

  if (folders.length === 0) {
    return (
      <EmptyState
        icon="folder"
        title="No folders yet"
        description="Create folders to choose who can open each one."
        className="my-4 flex-1 justify-center"
      />
    );
  }

  const roleSelectOptions = allowedRoles.map((r) => (
    <option key={r} value={r}>
      {roleLabel(r)}
    </option>
  ));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {error && (
        <Callout tone="danger" className="mx-4 mt-3">
          {error}
        </Callout>
      )}

      <div className="flex-1 overflow-y-auto">
        {flatNodes.length === 0 ? (
          <EmptyState compact title="No folders yet" className="px-4 py-3" />
        ) : (
          <div className="divide-y divide-divider">
            {flatNodes.map((node) => {
              const folderId = node.folder.id;
              const isExpanded = expandedFolderId === folderId;
              const count = overrideCounts.get(folderId) ?? 0;
              const perms = folderPerms.get(folderId) ?? [];
              const isLoading = loadingFolder === folderId;
              const isAddingHere = addingOverride === folderId;
              const availableForOverride = getAvailableMembersForFolder(folderId);
              const Chevron = isExpanded ? ChevronDownIcon : ChevronRightIcon;

              return (
                <div key={folderId}>
                  <button
                    type="button"
                    onClick={() => toggleFolder(folderId)}
                    aria-expanded={isExpanded}
                    className="flex h-row-lg w-full items-center gap-2 px-4 text-left transition-colors hover:bg-hover"
                    style={{ paddingLeft: `${16 + node.depth * 16}px` }}
                  >
                    <Chevron size={12} className="shrink-0 text-ink-muted" />
                    <span className="flex-1 truncate text-ink">{node.folder.name}</span>
                    {count > 0 && (
                      <span className="shrink-0 text-meta text-ink-muted">
                        {count} {count === 1 ? "override" : "overrides"}
                      </span>
                    )}
                  </button>

                  {isExpanded && (
                    <div className="border-t border-divider bg-well">
                      {isLoading ? (
                        <div className="flex items-center justify-center py-4">
                          <Spinner size={16} className="text-ink-muted" />
                        </div>
                      ) : perms.length === 0 && !isAddingHere ? (
                        <p className="px-6 py-2 text-meta text-ink-muted">Members use their vault role in this folder</p>
                      ) : (
                        <div className="divide-y divide-divider">
                          {perms.map((perm) => {
                            const isRemoveLoading = actionLoading === `remove-${folderId}-${perm.user_id}`;
                            return (
                              <div key={perm.id} className="flex h-row-lg items-center gap-3 px-6">
                                <p className="min-w-0 flex-1 truncate text-ink">{perm.user_display_name ?? perm.user_email ?? "Unknown"}</p>
                                <span className="text-meta text-ink-muted">{roleLabel(perm.role)}</span>
                                {myVaultRole === "admin" &&
                                  (isRemoveLoading ? (
                                    <span className="flex size-6 items-center justify-center">
                                      <Spinner size={16} className="text-ink-muted" />
                                    </span>
                                  ) : (
                                    <IconButton
                                      size="sm"
                                      icon="trash"
                                      tone="danger"
                                      label="Remove override"
                                      onClick={() => handleRemoveOverride(folderId, perm.user_id)}
                                    />
                                  ))}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {myVaultRole === "admin" && (
                        <div className="border-t border-divider px-6 py-2">
                          {isAddingHere ? (
                            <div className="flex items-center gap-2">
                              <Select value={selectedUserId} onChange={(e) => setSelectedUserId(e.target.value)} wrapperClassName="flex-1">
                                <option value="">Choose a member</option>
                                {availableForOverride.map((m) => (
                                  <option key={m.user_id} value={m.user_id}>
                                    {m.user_display_name ?? m.user_email ?? m.user_id}
                                  </option>
                                ))}
                              </Select>
                              <div className="w-24 shrink-0">
                                <Select value={selectedRole} onChange={(e) => setSelectedRole(e.target.value as VaultRole)}>
                                  {roleSelectOptions}
                                </Select>
                              </div>
                              <Button
                                size="sm"
                                variant="primary"
                                onClick={() => handleAddOverride(folderId)}
                                disabled={!selectedUserId}
                                loading={actionLoading === "add"}
                              >
                                Add
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setAddingOverride(null);
                                  setSelectedUserId("");
                                }}
                              >
                                Cancel
                              </Button>
                            </div>
                          ) : (
                            <Button
                              variant="link"
                              size="sm"
                              icon="plus"
                              onClick={() => {
                                setAddingOverride(folderId);
                                setSelectedUserId("");
                                setSelectedRole(allowedRoles.includes("viewer") ? "viewer" : allowedRoles[0]);
                              }}
                              disabled={availableForOverride.length === 0}
                            >
                              Add override
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {flatNodes.length > 0 && Array.from(overrideCounts.values()).every((c) => c === 0) && (
        <p className="border-t border-divider px-4 py-3 text-meta text-ink-muted">Members use their vault role in every folder</p>
      )}
    </div>
  );
}

// ---------- Main Dialog ----------

export default function VaultSettingsDialog({
  initialTab = "members",
  initialFolderId,
  onClose,
}: VaultSettingsDialogProps) {
  const { teamVaultId } = useVaultStore();
  const { teamVaults, myRole: myTeamRole } = useTeamStore();
  const { user } = useAuthStore();

  const [activeTab, setActiveTab] = useState<VaultSettingsTab>(
    initialFolderId ? "permissions" : initialTab
  );
  const [vaultMembers, setVaultMembers] = useState<TeamVaultMember[]>([]);
  const [loading, setLoading] = useState(true);

  const activeVault = teamVaults.find((v) => v.id === teamVaultId);
  const currentUserId = user?.id;
  const myVaultMembership = vaultMembers.find((m) => m.user_id === currentUserId);
  const myVaultRole = myVaultMembership?.role ?? "viewer";

  const loadVaultMembers = useCallback(async () => {
    if (!teamVaultId) return;
    setLoading(true);
    try {
      const members = await invoke<TeamVaultMember[]>(
        "team_vault_list_members",
        { teamVaultId }
      );
      setVaultMembers(members);
    } catch (err) {
      console.error("Failed to load vault members:", err);
    } finally {
      setLoading(false);
    }
  }, [teamVaultId]);

  useEffect(() => {
    loadVaultMembers();
  }, [loadVaultMembers]);

  // Its pages belong to the team vault in front; with none in front (it locked or closed) there is nothing to show.
  useEffect(() => {
    if (!teamVaultId) onClose();
  }, [teamVaultId, onClose]);

  const navItems = NAV_ITEMS.filter((item) => item.id !== "activity" || myTeamRole === "admin");

  if (!teamVaultId) return null;

  return (
    <Dialog open title="Vault settings" width={900} closeOnEscape={false} onClose={onClose} layout="custom">
      <DialogHeader subtitle={activeVault?.name} />

      <div className="flex h-dialog-tabbed min-h-0 border-y border-divider">
        <NavList
          items={navItems}
          value={activeTab}
          onChange={(id) => setActiveTab(id as VaultSettingsTab)}
          className="w-44 shrink-0 overflow-y-auto border-r border-divider p-2"
        />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {loading && activeTab !== "activity" ? (
            <div className="flex flex-1 items-center justify-center py-12">
              <Spinner size={24} className="text-ink-muted" />
            </div>
          ) : activeTab === "members" ? (
            <MembersTab
              key={teamVaultId}
              teamVaultId={teamVaultId}
              vaultMembers={vaultMembers}
              isTeamAdmin={myTeamRole === "admin"}
              loadVaultMembers={loadVaultMembers}
            />
          ) : activeTab === "permissions" ? (
            <FolderPermissionsTab
              teamVaultId={teamVaultId}
              vaultMembers={vaultMembers}
              myVaultRole={myVaultRole}
              initialFolderId={initialFolderId}
            />
          ) : (
            <AuditLogViewer embedded teamVaultId={teamVaultId} />
          )}
        </div>
      </div>

      <DialogFooter divided>
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
