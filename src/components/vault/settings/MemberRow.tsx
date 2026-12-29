import { Button, IconButton, Select, SettingsRow } from "@conduit/design-system";
import type { TeamVaultMember } from "../../../stores/teamStore";
import type { IdentityKeyStatus } from "../identityKeys";
import { ComparedBefore, SafetyNumberLine } from "./SafetyNumber";
import { ROLE_OPTIONS, roleLabel } from "./roles";

interface MemberRowProps {
  member: TeamVaultMember;
  isSelf: boolean;
  isTeamAdmin: boolean;
  /** Other rows of the list carry a role field and a button, so a role in words stands under theirs. */
  besideFields: boolean;
  removing: boolean;
  busy: boolean;
  status: IdentityKeyStatus | undefined;
  onTrust: (() => void) | undefined;
  onRole: (role: string) => void;
  onAskRemove: () => void;
  onRemove: () => void;
  onKeep: () => void;
}

export default function MemberRow({ member, isSelf, isTeamAdmin, besideFields, removing, busy, status, onTrust, onRole, onAskRemove, onRemove, onKeep }: MemberRowProps) {
  const editable = isTeamAdmin && !isSelf;

  const control = removing ? (
    <>
      <span className="text-meta text-danger">Remove?</span>
      <Button size="sm" variant="danger" onClick={onRemove} loading={busy}>
        Yes
      </Button>
      <Button size="sm" variant="ghost" onClick={onKeep}>
        No
      </Button>
    </>
  ) : editable ? (
    <>
      <div className="w-24 shrink-0">
        <Select value={member.role} onChange={(e) => onRole(e.target.value)} disabled={busy}>
          {ROLE_OPTIONS.map((r) => (
            <option key={r} value={r}>
              {roleLabel(r)}
            </option>
          ))}
        </Select>
      </div>
      <IconButton size="sm" icon="trash" tone="danger" label="Remove member" onClick={onAskRemove} className="-mr-1" />
    </>
  ) : besideFields ? (
    <>
      <span className="w-24 shrink-0 pl-2.75 text-meta text-ink-muted">{roleLabel(member.role)}</span>
      <span className="-mr-1 size-6 shrink-0" />
    </>
  ) : (
    <span className="text-meta text-ink-muted">{roleLabel(member.role)}</span>
  );

  return (
    <SettingsRow
      title={member.user_display_name ?? member.user_email ?? "Unknown"}
      badge={isSelf && <span className="shrink-0 text-meta text-ink-muted">(you)</span>}
      description={
        <>
          {member.user_email && member.user_display_name && <p>{member.user_email}</p>}
          <SafetyNumberLine status={status} onTrust={onTrust} />
          <ComparedBefore status={status} />
        </>
      }
      control={control}
    />
  );
}
