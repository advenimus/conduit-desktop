import { Button, Select } from "@conduit/design-system";
import type { TeamMember } from "../../../stores/teamStore";
import { fullName, keyBlocker, personOf, type IdentityKeyStatus, type ListedPerson } from "../identityKeys";
import { ComparedBefore, SafetyNumberLine } from "./SafetyNumber";
import { ROLE_OPTIONS, roleLabel, type VaultRole } from "./roles";

interface AddMemberFormProps {
  /** The team's members who are not in this vault. */
  choices: readonly TeamMember[];
  userId: string;
  role: VaultRole;
  selected: ListedPerson | undefined;
  status: IdentityKeyStatus | undefined;
  adding: boolean;
  onUserId: (userId: string) => void;
  onRole: (role: VaultRole) => void;
  onAdd: () => void;
  onCancel: () => void;
  onTrust: (() => void) | undefined;
}

export default function AddMemberForm({ choices, userId, role, selected, status, adding, onUserId, onRole, onAdd, onCancel, onTrust }: AddMemberFormProps) {
  const blocker = keyBlocker(status, selected?.name || "This teammate");
  return (
    <div className="flex flex-col gap-2 border-b border-hairline py-3 last:border-0" data-testid="add-member-form">
      <div className="flex items-center gap-3">
        <Select value={userId} onChange={(e) => onUserId(e.target.value)} wrapperClassName="flex-1" aria-label="Team member">
          <option value="">Choose a team member</option>
          {choices.map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {fullName(personOf(m))}
            </option>
          ))}
        </Select>
        <div className="w-24 shrink-0">
          <Select value={role} onChange={(e) => onRole(e.target.value as VaultRole)} aria-label="Role">
            {ROLE_OPTIONS.map((r) => (
              <option key={r} value={r}>
                {roleLabel(r)}
              </option>
            ))}
          </Select>
        </div>
        <Button onClick={onAdd} disabled={!selected || blocker !== null || !status?.fingerprint} loading={adding}>
          Add
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {selected && (
        <div className="text-meta text-ink-muted" data-testid="add-member-key">
          <SafetyNumberLine status={status} onTrust={onTrust} />
          <ComparedBefore status={status} />
          {blocker === null && status?.fingerprint && (
            <p>Ask {fullName(selected)} to read their safety number from Settings &gt; Team. Add them only if it matches.</p>
          )}
          {status?.state !== "none" && blocker && <p className="text-warning">{blocker}</p>}
        </div>
      )}
    </div>
  );
}
