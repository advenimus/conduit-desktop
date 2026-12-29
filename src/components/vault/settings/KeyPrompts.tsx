import { Button, Callout } from "@conduit/design-system";
import { fullName, keyBlocker, type IdentityKeyStatus, type ListedPerson } from "../identityKeys";
import { ComparedBefore, NewKeyMember, type NewKeyRow } from "./SafetyNumber";

export interface Trusting {
  person: ListedPerson;
  status: IdentityKeyStatus;
}

interface TrustKeyPromptProps {
  trusting: Trusting;
  busy: boolean;
  onTrust: () => void;
  onCancel: () => void;
}

export function TrustKeyPrompt({ trusting, busy, onTrust, onCancel }: TrustKeyPromptProps) {
  const { person, status } = trusting;
  return (
    <Callout
      tone="warning"
      title={`Trust ${person.name}'s ${status.state === "changed" ? "new key" : "key"}?`}
      actions={
        <>
          <Button size="sm" onClick={onTrust} loading={busy}>
            It matches, trust it
          </Button>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </>
      }
    >
      <ComparedBefore status={status} />
      <p>
        Ask {fullName(person)} to read their safety number from Settings &gt; Team. Trust it only if it is{" "}
        <span className="select-all font-mono">{status.fingerprint}</span>.
      </p>
    </Callout>
  );
}

interface NewKeyPromptProps {
  rows: NewKeyRow[];
  currentUserId: string | undefined;
  busy: boolean;
  onGive: () => void;
  onCancel: () => void;
}

export function NewKeyPrompt({ rows, currentUserId, busy, onGive, onCancel }: NewKeyPromptProps) {
  const notReady = rows.flatMap(({ person, status }) =>
    status.state === "trusted" ? [] : [keyBlocker(status, person.name || "Unknown") ?? `Compare ${person.name || "Unknown"}'s safety number first.`]);
  return (
    <Callout
      tone="warning"
      title={rows.length === 1 ? "Give this person the new vault key?" : `Give these ${rows.length} people the new vault key?`}
      actions={
        <>
          <Button size="sm" onClick={onGive} disabled={notReady.length > 0} loading={busy}>
            Give them the new key
          </Button>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </>
      }
    >
      <ul className="max-h-40 overflow-y-auto" data-testid="new-key-members">
        {rows.map((row) => (
          <NewKeyMember key={row.person.userId} {...row} isSelf={row.person.userId === currentUserId} />
        ))}
      </ul>
      {notReady.length > 0 && (
        <div className="mt-2 space-y-1 text-warning">
          {notReady.map((why) => (
            <p key={why}>{why}</p>
          ))}
        </div>
      )}
      <p className="mt-2">If someone should not be here, cancel and remove them first.</p>
    </Callout>
  );
}
