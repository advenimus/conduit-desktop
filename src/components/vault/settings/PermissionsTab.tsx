import { useEffect, useMemo, useState } from "react";
import { Callout, Card, EmptyState } from "@conduit/design-system";
import { invoke } from "../../../lib/electron";
import { useEntryStore } from "../../../stores/entryStore";
import { useTeamStore, type FolderPermission, type TeamVaultMember } from "../../../stores/teamStore";
import { errorText } from "../../../lib/errorText";
import FolderPermissionRow from "./FolderPermissionRow";
import { folderRows } from "./folderTree";
import { PAGE_NOTICES, PAGE_SCROLL } from "./layout";
import { rolesAtOrBelow, type VaultRole } from "./roles";

interface PermissionsTabProps {
  teamVaultId: string;
  vaultMembers: TeamVaultMember[];
  myVaultRole: VaultRole;
  initialFolderId?: string;
}

export default function PermissionsTab({ teamVaultId, vaultMembers, myVaultRole, initialFolderId }: PermissionsTabProps) {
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

  const flatNodes = useMemo(() => folderRows(folders), [folders]);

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
      await loadFolderPerms(folderId);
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

  const startAdding = (folderId: string) => {
    setAddingOverride(folderId);
    setSelectedUserId("");
    setSelectedRole(allowedRoles.includes("viewer") ? "viewer" : allowedRoles[0]);
  };

  const stopAdding = () => {
    setAddingOverride(null);
    setSelectedUserId("");
  };

  if (folders.length === 0) {
    return (
      <EmptyState
        icon="folder"
        title="No folders yet"
        description="Create folders to choose who can open each one."
        className="flex-1 justify-center"
      />
    );
  }

  const inherited = flatNodes.length > 0 && Array.from(overrideCounts.values()).every((c) => c === 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {error && (
        <div className={PAGE_NOTICES}>
          <Callout tone="danger">{error}</Callout>
        </div>
      )}

      <div className={PAGE_SCROLL}>
        {flatNodes.length === 0 ? (
          <EmptyState compact flush title="No folders yet" />
        ) : (
          <Card inset="rows">
            {flatNodes.map((node) => {
              const folderId = node.folder.id;
              return (
                <FolderPermissionRow
                  key={folderId}
                  name={node.folder.name}
                  folderId={folderId}
                  depth={node.depth}
                  expanded={expandedFolderId === folderId}
                  count={overrideCounts.get(folderId) ?? 0}
                  perms={folderPerms.get(folderId) ?? []}
                  loading={loadingFolder === folderId}
                  canEdit={myVaultRole === "admin"}
                  removing={actionLoading}
                  adding={addingOverride === folderId}
                  choices={getAvailableMembersForFolder(folderId)}
                  selectedUserId={selectedUserId}
                  selectedRole={selectedRole}
                  allowedRoles={allowedRoles}
                  busy={actionLoading === "add"}
                  onToggle={() => toggleFolder(folderId)}
                  onRemove={(userId) => handleRemoveOverride(folderId, userId)}
                  onStartAdding={() => startAdding(folderId)}
                  onStopAdding={stopAdding}
                  onUserId={setSelectedUserId}
                  onRole={setSelectedRole}
                  onAdd={() => handleAddOverride(folderId)}
                />
              );
            })}
          </Card>
        )}
        {inherited && <p className="mt-2 text-meta text-ink-muted">Members use their vault role in every folder.</p>}
      </div>
    </div>
  );
}
