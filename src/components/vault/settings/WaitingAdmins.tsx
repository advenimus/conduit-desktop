import { Button, SettingsRow } from "@conduit/design-system";
import { SettingsSection } from "../../settings/SettingsSection";
import { keyBlocker, type IdentityKeyStatus, type ListedPerson, type WaitingAdmin } from "../identityKeys";
import { ComparedBefore, SafetyNumberLine } from "./SafetyNumber";

interface WaitingAdminsProps {
  waiting: readonly WaitingAdmin[];
  statuses: ReadonlyMap<string, IdentityKeyStatus>;
  busy: string | null;
  trustFor: (person: ListedPerson) => (() => void) | undefined;
  onAdd: (person: ListedPerson) => void;
}

export default function WaitingAdmins({ waiting, statuses, busy, trustFor, onAdd }: WaitingAdminsProps) {
  return (
    <SettingsSection
      title="Team admins not in this vault"
      description="Ask each one to read their safety number from Settings > Team. Add them only if it matches the number here."
      data-testid="waiting-admins"
    >
      {waiting.map((admin) => {
        const status = statuses.get(admin.user_id);
        const person = { userId: admin.user_id, name: admin.name, email: admin.email };
        return (
          <SettingsRow
            key={admin.user_id}
            title={admin.name}
            description={
              <>
                {admin.email !== admin.name && <p>{admin.email}</p>}
                <SafetyNumberLine status={status} onTrust={trustFor(person)} />
                <ComparedBefore status={status} />
              </>
            }
            control={
              <Button
                size="sm"
                disabled={keyBlocker(status, admin.name) !== null || !status?.fingerprint}
                loading={busy === `admin:${admin.user_id}`}
                onClick={() => onAdd(person)}
              >
                Add as admin
              </Button>
            }
          />
        );
      })}
    </SettingsSection>
  );
}
