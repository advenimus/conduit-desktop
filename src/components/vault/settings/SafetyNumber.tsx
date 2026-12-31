import { Button, Tag } from "@conduit/design-system";
import { fullName, type IdentityKeyStatus, type ListedPerson } from "../identityKeys";

const TRUST_LABEL: Partial<Record<IdentityKeyStatus["state"], string>> = { changed: "Trust new key", renamed: "Compare again", new: "Trust key" };

export function SafetyNumberLine({ status, onTrust }: { status: IdentityKeyStatus | undefined; onTrust?: () => void }) {
  if (!status) return null;
  if (status.state === "none") return <p className="text-meta text-ink-muted">No team access yet</p>;
  return (
    <p className="flex min-h-5 flex-wrap items-center gap-x-1.5 text-meta text-ink-muted">
      <span>Safety number</span>
      <span className="select-all font-mono text-ink-secondary" data-testid="safety-number">{status.fingerprint}</span>
      {status.state === "changed" && <Tag tone="warning">Key changed</Tag>}
      {status.state === "renamed" && status.compared && onTrust && <Tag tone="warning">Name or email changed</Tag>}
      {status.state === "new" && onTrust && <Tag tone="neutral">Not compared</Tag>}
      {status.state !== "trusted" && onTrust && status.fingerprint && (
        <Button size="sm" variant="link" onClick={onTrust}>
          {TRUST_LABEL[status.state]}
        </Button>
      )}
    </p>
  );
}

/** Who a key was compared with, while the person or their key is another one now. */
export function ComparedBefore({ status }: { status: IdentityKeyStatus | undefined }) {
  if (!status?.compared || status.state === "trusted") return null;
  return (
    <p className="text-meta text-ink-muted" data-testid="compared-before">
      You compared {status.state === "changed" ? "the earlier number" : "this number"} with {fullName(status.compared)}
    </p>
  );
}

export interface NewKeyRow {
  person: ListedPerson;
  status: IdentityKeyStatus;
}

/** Someone who gets the new key, under the name and email their safety number was compared with. */
export function NewKeyMember({ person, status, isSelf }: NewKeyRow & { isSelf: boolean }) {
  const saved = status.compared ?? person;
  return (
    <li className="py-1">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-ink">
          {saved.name || "Unknown"}
          {isSelf && " (you)"}
        </span>
        <span className="text-meta">{saved.email !== saved.name ? saved.email : !saved.email && person.userId}</span>
      </p>
      <SafetyNumberLine status={status} />
      {fullName(saved) !== fullName(person) && <p className="text-meta">The team now lists them as {fullName(person)}</p>}
    </li>
  );
}
