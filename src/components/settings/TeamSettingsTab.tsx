import { useCallback, useEffect, useState } from 'react';
import { TEAM_LOAD_ERROR, useTeamStore } from '../../stores/teamStore';
import { useVaultStore } from '../../stores/vaultStore';
import { useAuthStore } from '../../stores/authStore';
import AuditLogViewer from '../vault/AuditLogViewer';
import TeamVaultsFailed, { useTeamVaultsFailed } from '../vault/TeamVaultsFailed';
import TeamAgentTrustSetting from './TeamAgentTrustSetting';
import TeamAgentMemorySetting from './TeamAgentMemorySetting';
import RecoveryPassphraseNotice from './RecoveryPassphraseNotice';
import { ExternalLinkIcon, PlusIcon, UsersIcon } from "@conduit/design-system/icons";
import { Button, EmptyState, ReadOutCode, SettingsRow, Tag } from "@conduit/design-system";
import { HINT } from "./settings-styles";
import { SettingsEmpty, SettingsSection, SettingsSheet } from "./SettingsSection";
import { titleWhenCut } from "../../lib/cutTitle";
import { formatDate } from "../../lib/format";
import { invoke } from "../../lib/electron";

/** A name from the server, on one line. */
function CutName({ children }: { children: string }) {
  return (
    <span className="block truncate" onPointerEnter={titleWhenCut}>
      {children}
    </span>
  );
}

/** Settings > Team: the team, its agent switches, members, your safety number and the team vaults. */
export default function TeamSettingsTab() {
  const accountId = useAuthStore((s) => s.user?.id);
  return <TeamSettings key={accountId} />;
}

function SafetyNumberSection({ safetyNumber }: { safetyNumber: string | null }) {
  return (
    <SettingsSection title="Your safety number" content="text">
      {safetyNumber ? (
        <div className="space-y-2">
          <ReadOutCode data-testid="own-safety-number">{safetyNumber}</ReadOutCode>
          <p className={HINT}>Teammates see this number when they add you to a team vault; read it to them so they can check it matches. A new device of yours asks about it too.</p>
        </div>
      ) : (
        <p className={HINT}>Set up team access on this computer to get your safety number.</p>
      )}
    </SettingsSection>
  );
}

function TeamSettings() {
  const { team, members, myRole, teamVaults, error, loadTeam, loadMembers, loadTeamVaults } = useTeamStore();
  const { vaultType, teamVaultId } = useVaultStore();
  const { profile, isAuthenticated, authMode } = useAuthStore();
  const teamVaultsFailed = useTeamVaultsFailed();
  const [showAuditLog, setShowAuditLog] = useState(false);
  const [safetyNumber, setSafetyNumber] = useState<string | null>(null);

  const loadAll = useCallback(() => {
    void loadTeam();
    void loadMembers();
    void loadTeamVaults();
  }, [loadTeam, loadMembers, loadTeamVaults]);

  useEffect(() => {
    if (isAuthenticated && authMode === 'authenticated') loadAll();
  }, [isAuthenticated, authMode, loadAll]);

  useEffect(() => {
    if (!isAuthenticated || authMode !== 'authenticated') return;
    let cancelled = false;
    invoke<string | null>('identity_key_fingerprint')
      .then((fp) => {
        if (!cancelled) setSafetyNumber(fp ?? null);
      })
      .catch((err) => console.warn('Could not read your safety number:', err));
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, authMode]);

  if (authMode === 'local') {
    return <EmptyState icon={UsersIcon} title="Not signed in" description="Sign in to use team features." />;
  }

  // Someone without a team can still be in a team vault, and compares this number.
  const ownNumber = safetyNumber && <SafetyNumberSection safetyNumber={safetyNumber} />;

  if (!team && error === TEAM_LOAD_ERROR) {
    return (
      <>
        <EmptyState
          icon={UsersIcon}
          title="Couldn't load your team"
          description="Check your connection and try again."
          action={<Button onClick={loadAll}>Retry</Button>}
        />
        {ownNumber}
      </>
    );
  }

  if (!team) {
    return (
      <>
        <EmptyState
          icon={UsersIcon}
          title="No team"
          description={profile?.is_team_member ? "You're not a member of any team yet." : "Create or join a team on the website."}
          action={
            <Button iconEnd={ExternalLinkIcon} onClick={() => void window.electron.invoke('auth_open_account')}>
              Manage on conduitdesktop.com
            </Button>
          }
        />
        {ownNumber}
      </>
    );
  }

  const adminNames = members
    .filter((m) => m.role === 'admin')
    .map((a) => a.user_display_name ?? a.user_email ?? 'Unknown')
    .join(', ');

  return (
    <div className="space-y-6">
      <RecoveryPassphraseNotice />

      <SettingsSheet>
        <SettingsRow
          title={<CutName>{team.name}</CutName>}
          description={
            <span className="tabular-nums">
              {members.length} of {team.max_seats} seats{myRole ? `, you are ${myRole === 'admin' ? 'an admin' : `a ${myRole}`}` : ''}
            </span>
          }
        />
      </SettingsSheet>

      <SettingsSection title="Agents">
        <TeamAgentTrustSetting />
        <TeamAgentMemorySetting />
      </SettingsSection>

      <SettingsSection title="Members">
        {members.map((member) => (
          <SettingsRow
            key={member.id}
            title={<CutName>{member.user_display_name ?? member.user_email ?? 'Unknown'}</CutName>}
            description={<span className="tabular-nums">Joined {formatDate(member.joined_at)}</span>}
            control={<span className="text-meta text-ink-muted capitalize">{member.role}</span>}
          />
        ))}
        {members.length === 0 && <SettingsEmpty title="No members loaded" />}
      </SettingsSection>

      <SafetyNumberSection safetyNumber={safetyNumber} />

      <SettingsSection
        title="Team vaults"
        actions={
          myRole === 'admin' && (
            <Button
              variant="ghost"
              size="sm"
              icon={PlusIcon}
              onClick={() => document.dispatchEvent(new CustomEvent('conduit:create-team-vault'))}
            >
              Create
            </Button>
          )
        }
      >
        {teamVaults.length > 0 ? (
          teamVaults.map((vault) => {
            const isActive = vaultType === 'team' && teamVaultId === vault.id;
            return (
              <SettingsRow
                key={vault.id}
                title={<CutName>{vault.name}</CutName>}
                description={
                  <>
                    <span className="tabular-nums">{vault.member_count}</span> {vault.member_count === 1 ? 'member' : 'members'}
                    {vault.description && <span> &middot; {vault.description}</span>}
                  </>
                }
                control={isActive && <Tag tone="neutral">Active</Tag>}
              />
            );
          })
        ) : teamVaultsFailed ? (
          <TeamVaultsFailed className="my-3" />
        ) : (
          <SettingsEmpty title={myRole !== 'admin' && adminNames ? `No team vaults yet. Ask ${adminNames} to create the first one.` : 'No team vaults yet'} />
        )}
      </SettingsSection>

      <div className="flex flex-wrap items-center gap-2">
        {myRole === 'admin' && <Button onClick={() => setShowAuditLog(true)}>View audit log</Button>}
        <Button iconEnd={ExternalLinkIcon} onClick={() => void window.electron.invoke('auth_open_account')}>
          Manage team on conduitdesktop.com
        </Button>
      </div>

      {showAuditLog && <AuditLogViewer onClose={() => setShowAuditLog(false)} />}
    </div>
  );
}
