import { useEffect, useMemo, useState } from "react";
import { Button, Callout, SettingsRow } from "@conduit/design-system";
import { invoke } from "../../../lib/electron";
import { useTeamStore, type TeamVaultMember } from "../../../stores/teamStore";
import { useAuthStore } from "../../../stores/authStore";
import { errorText } from "../../../lib/errorText";
import { SettingsEmpty, SettingsSection } from "../../settings/SettingsSection";
import { personOf, readIdentityKeys, useIdentityKeys, type ListedPerson } from "../identityKeys";
import AddMemberForm from "./AddMemberForm";
import MemberRow from "./MemberRow";
import WaitingAdmins from "./WaitingAdmins";
import { NewKeyPrompt, TrustKeyPrompt, type Trusting } from "./KeyPrompts";
import type { NewKeyRow } from "./SafetyNumber";
import { PAGE_NOTICES, PAGE_SCROLL } from "./layout";
import type { VaultRole } from "./roles";

interface MembersTabProps {
  teamVaultId: string;
  vaultMembers: TeamVaultMember[];
  isTeamAdmin: boolean;
  loadVaultMembers: () => Promise<void>;
}

export default function MembersTab({ teamVaultId, vaultMembers, isTeamAdmin: hasAdminRole, loadVaultMembers }: MembersTabProps) {
  const { members: teamMembers, loadMembers } = useTeamStore();
  const { user } = useAuthStore();
  const [error, setError] = useState<string | null>(null);
  const [addingMember, setAddingMember] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [selectedRole, setSelectedRole] = useState<VaultRole>("editor");
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [newKeyFor, setNewKeyFor] = useState<NewKeyRow[] | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [trusting, setTrusting] = useState<Trusting | null>(null);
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

  const people = useMemo(
    () => [...new Map([...teamMembers, ...vaultMembers].map((m) => [m.user_id, personOf(m)])).values()].sort((a, b) => (a.userId < b.userId ? -1 : 1)),
    [vaultMembers, teamMembers],
  );
  const { statuses, waiting, reload: reloadKeys } = useIdentityKeys(people, teamVaultId, isTeamAdmin);

  const addMember = async (person: ListedPerson, role: VaultRole, loadingKey: string) => {
    if (!teamVaultId) return false;
    setActionLoading(loadingKey);
    setError(null);
    try {
      await invoke("team_vault_add_member", {
        teamVaultId,
        ...person,
        role,
        fingerprint: statuses.get(person.userId)?.fingerprint ?? undefined,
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
    if (!selected) return;
    if (await addMember(selected, selectedRole, "add")) {
      setAddingMember(false);
      setSelectedUserId("");
      setSelectedRole("editor");
    }
  };

  const handleTrustKey = async () => {
    if (!trusting) return;
    setActionLoading(`trust:${trusting.person.userId}`);
    setError(null);
    try {
      await invoke("team_identity_trust_key", { ...trusting.person, fingerprint: trusting.status.fingerprint });
      setTrusting(null);
      await reloadKeys();
    } catch (err) {
      setError(errorText(err, "Couldn't trust the key"));
    } finally {
      setActionLoading(null);
    }
  };

  const askTrust = (person: ListedPerson) => {
    const status = statuses.get(person.userId);
    if (!status?.fingerprint) return;
    setNewKeyFor(null);
    setTrusting({ person, status });
  };

  /** Adding someone compares a key seen for the first time, so only a trusted one that no longer fits is compared on its own there. */
  const trustBeforeAdding = (person: ListedPerson) => {
    const state = statuses.get(person.userId)?.state;
    return state === "changed" || state === "renamed" ? () => askTrust(person) : undefined;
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

  const askRotateKey = async () => {
    setActionLoading("rotate");
    setError(null);
    try {
      const members = (await invoke<TeamVaultMember[]>("team_vault_list_members", { teamVaultId })).map(personOf);
      const now = await readIdentityKeys(members);
      const rows = members.flatMap((person) => {
        const status = now.get(person.userId);
        return status ? [{ person, status }] : [];
      });
      if (rows.length !== members.length) throw new Error("a member has no key status");
      setTrusting(null);
      setNewKeyFor(rows);
      if (rows.some((row) => row.status.state !== "trusted")) {
        void loadVaultMembers();
        void reloadKeys();
      }
    } catch {
      setError("Couldn't read who is in this vault. Try again.");
    }
    setActionLoading(null);
  };

  const handleRotateKey = async () => {
    if (!teamVaultId || !newKeyFor) return;
    setActionLoading("rotate");
    setError(null);
    try {
      await invoke("team_vault_rotate_key", { teamVaultId, members: newKeyFor.map(({ person, status }) => ({ ...person, ...status.compared, fingerprint: status.fingerprint })) });
    } catch (err) {
      setError(errorText(err, "Failed to rotate vault key"));
      await loadVaultMembers();
      await reloadKeys();
    } finally {
      setNewKeyFor(null);
      setActionLoading(null);
    }
  };

  const vaultMemberIds = new Set(vaultMembers.map((m) => m.user_id));
  const availableMembers = teamMembers.filter(
    (m) => !vaultMemberIds.has(m.user_id)
  );
  const selectedMember = availableMembers.find((m) => m.user_id === selectedUserId);
  const selected = selectedMember ? personOf(selectedMember) : undefined;
  const selectedStatus = selectedUserId ? statuses.get(selectedUserId) : undefined;

  const stopAdding = () => {
    setAddingMember(false);
    setSelectedUserId("");
  };

  const unavailable = hasAdminRole && available === false;
  const showForm = isTeamAdmin && addingMember;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {(unavailable || error || trusting || newKeyFor) && (
        <div className={PAGE_NOTICES}>
          {unavailable && (
            <Callout tone="warning">
              Membership changes and key rotation are temporarily unavailable while the service is being updated.
            </Callout>
          )}
          {error && <Callout tone="danger">{error}</Callout>}

          {trusting && (
            <TrustKeyPrompt
              trusting={trusting}
              busy={actionLoading === `trust:${trusting.person.userId}`}
              onTrust={handleTrustKey}
              onCancel={() => setTrusting(null)}
            />
          )}

          {newKeyFor && (
            <NewKeyPrompt
              rows={newKeyFor}
              currentUserId={user?.id}
              busy={actionLoading === "rotate"}
              onGive={handleRotateKey}
              onCancel={() => setNewKeyFor(null)}
            />
          )}
        </div>
      )}

      <div className={PAGE_SCROLL}>
        <div className="space-y-6">
          <SettingsSection
            title={`${vaultMembers.length} ${vaultMembers.length === 1 ? "member" : "members"}`}
            actions={
              isTeamAdmin && !addingMember && (
                <Button size="sm" variant="secondary" icon="plus" onClick={() => setAddingMember(true)}>
                  Add team member
                </Button>
              )
            }
          >
            {showForm && (
              <AddMemberForm
                choices={availableMembers}
                userId={selectedUserId}
                role={selectedRole}
                selected={selected}
                status={selectedStatus}
                adding={actionLoading === "add"}
                onUserId={setSelectedUserId}
                onRole={setSelectedRole}
                onAdd={handleAddMember}
                onCancel={stopAdding}
                onTrust={selected ? trustBeforeAdding(selected) : undefined}
              />
            )}

            {vaultMembers.length === 0 ? (
              <SettingsEmpty title="No members in this vault" />
            ) : (
              <div>
                {vaultMembers.map((member) => {
                  const isSelf = member.user_id === user?.id;
                  return (
                    <MemberRow
                      key={member.user_id}
                      member={member}
                      isSelf={isSelf}
                      isTeamAdmin={isTeamAdmin}
                      besideFields={isTeamAdmin && vaultMembers.length > 1}
                      removing={removingId === member.user_id}
                      busy={actionLoading === member.user_id}
                      status={statuses.get(member.user_id)}
                      onTrust={isTeamAdmin && !isSelf && member.user_email ? () => askTrust(personOf(member)) : undefined}
                      onRole={(role) => handleUpdateRole(member.user_id, role)}
                      onAskRemove={() => setRemovingId(member.user_id)}
                      onRemove={() => handleRemoveMember(member.user_id)}
                      onKeep={() => setRemovingId(null)}
                    />
                  );
                })}
              </div>
            )}
          </SettingsSection>

          {isTeamAdmin && waiting.length > 0 && (
            <WaitingAdmins
              waiting={waiting}
              statuses={statuses}
              busy={actionLoading}
              trustFor={trustBeforeAdding}
              onAdd={(person) => void addMember(person, "admin", `admin:${person.userId}`)}
            />
          )}

          {isTeamAdmin && (
            <SettingsSection title="Security">
              <SettingsRow
                title="Vault key"
                description="Makes a new key; removed members lose access to new changes."
                control={
                  <Button size="sm" icon="refresh" onClick={askRotateKey} disabled={newKeyFor !== null} loading={actionLoading === "rotate"}>
                    Rotate key
                  </Button>
                }
              />
            </SettingsSection>
          )}
        </div>
      </div>
    </div>
  );
}
