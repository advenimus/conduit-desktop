/**
 * Amber banner shown in the vault panel when the user has pending team invitations.
 * Polls every 5 minutes for new invitations.
 */

import { useEffect } from 'react';
import { useTeamStore } from '../../stores/teamStore';
import { Banner, IconButton } from "@conduit/design-system";
import { titleWhenCut } from "../../lib/cutTitle";

export function TeamInvitationBanner({ className }: { className?: string }) {
  const { pendingInvitations, checkInvitations, acceptInvitation, declineInvitation } = useTeamStore();

  // Poll for invitations every 5 minutes
  useEffect(() => {
    checkInvitations();
    const interval = setInterval(checkInvitations, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [checkInvitations]);

  if (pendingInvitations.length === 0) return null;

  return (
    <div className={className}>
      {pendingInvitations.map((invitation) => (
        <Banner key={invitation.id} tone="warn" icon="users" status={false}>
          <span className="flex items-center gap-1">
            <span className="min-w-0 flex-1 truncate" onPointerEnter={titleWhenCut}>
              Team invite: <span className="font-medium">{invitation.team_name ?? 'Unknown'}</span>
            </span>
            <IconButton size="sm" icon="check" label="Accept" onClick={() => acceptInvitation(invitation.id)} />
            <IconButton size="sm" icon="close" label="Decline" onClick={() => declineInvitation(invitation.id)} />
          </span>
        </Banner>
      ))}
    </div>
  );
}
