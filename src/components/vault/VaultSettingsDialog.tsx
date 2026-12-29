import { useState, useEffect, useCallback } from "react";
import { invoke } from "../../lib/electron";
import { useTeamStore, type TeamVaultMember } from "../../stores/teamStore";
import { useVaultStore } from "../../stores/vaultStore";
import { useAuthStore } from "../../stores/authStore";
import AuditLogViewer from "./AuditLogViewer";
import MembersTab from "./settings/MembersTab";
import PermissionsTab from "./settings/PermissionsTab";
import { PAGE_NOTICES } from "./settings/layout";
import { Button, Callout, Dialog, DialogFooter, DialogHeader, EmptyState, NavList, Spinner, type NavItem } from "@conduit/design-system";
import { titleWhenCut } from "../../lib/cutTitle";

interface VaultSettingsDialogProps {
  initialTab?: VaultSettingsTab;
  initialFolderId?: string;
  onClose: () => void;
}

type VaultSettingsTab = "members" | "permissions" | "activity";

const NAV_ITEMS: ReadonlyArray<NavItem & { id: VaultSettingsTab }> = [
  { id: "members", icon: "users", label: "Members" },
  { id: "permissions", icon: "shield", label: "Permissions" },
  { id: "activity", icon: "history", label: "Activity" },
];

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
  const [membersFailed, setMembersFailed] = useState(false);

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
      setMembersFailed(false);
    } catch (err) {
      console.error("Failed to load vault members:", err);
      setMembersFailed(true);
    } finally {
      setLoading(false);
    }
  }, [teamVaultId]);

  useEffect(() => {
    setVaultMembers([]);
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
      <DialogHeader
        divided
        subtitle={
          activeVault && (
            <span className="truncate" onPointerEnter={titleWhenCut}>
              {activeVault.name}
            </span>
          )
        }
      />

      <div className="flex h-dialog-tabbed min-h-0 border-y border-hairline">
        <NavList
          items={navItems}
          value={activeTab}
          onChange={(id) => setActiveTab(id as VaultSettingsTab)}
          className="w-44 shrink-0 overflow-y-auto p-2"
        />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-hairline">
          {membersFailed && vaultMembers.length > 0 && activeTab !== "activity" && (
            <div className={PAGE_NOTICES}>
              <Callout tone="warning">Couldn't read the members again. This list may be out of date.</Callout>
            </div>
          )}
          {loading && vaultMembers.length === 0 && activeTab !== "activity" ? (
            <div className="flex flex-1 items-center justify-center">
              <Spinner size={24} className="text-ink-muted" />
            </div>
          ) : membersFailed && vaultMembers.length === 0 && activeTab !== "activity" ? (
            <EmptyState
              icon="users"
              title="Couldn't load the members"
              description="Check your connection and try again."
              className="flex-1 justify-center"
              action={<Button size="sm" onClick={() => void loadVaultMembers()}>Retry</Button>}
            />
          ) : activeTab === "members" ? (
            <MembersTab
              key={teamVaultId}
              teamVaultId={teamVaultId}
              vaultMembers={vaultMembers}
              isTeamAdmin={myTeamRole === "admin"}
              loadVaultMembers={loadVaultMembers}
            />
          ) : activeTab === "permissions" ? (
            <PermissionsTab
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
