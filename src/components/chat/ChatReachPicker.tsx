import { Checkbox } from "../ui";
import { useVaultStore } from "../../stores/vaultStore";
import type { VaultReach } from "../../lib/chatEvents";
import { ALL_OPEN_VAULTS_LABEL, LATER_VAULTS_NOTE, reachRows, withAll, withVault } from "../../lib/chatReach";

function Tag({ text }: { text: string }) {
  return <span className="ml-1.5 text-meta text-ink-muted">{text}</span>;
}

/** "All open vaults", or the vaults ticked: what a chat can reach, for New chat and the header chips. */
export default function ChatReachPicker({ reach, onChange, className = "w-72" }: { reach: VaultReach; onChange: (reach: VaultReach) => void; className?: string }) {
  const openVaults = useVaultStore((s) => s.openVaults);
  const rows = reachRows(reach, openVaults);
  const all = reach.kind === "all";
  const ticked = rows.filter((r) => r.checked).length;
  return (
    <div data-cv-chat-reach-picker="" className={`flex flex-col rounded border border-card-border text-left ${className}`}>
      <Checkbox
        className="border-b border-divider px-3 py-2"
        checked={all}
        onChange={(on) => onChange(withAll(on, openVaults))}
        description={LATER_VAULTS_NOTE}
      >
        <span className="font-semibold text-ink">{ALL_OPEN_VAULTS_LABEL}</span>
      </Checkbox>
      {rows.map((row) => (
        <Checkbox
          key={row.id}
          className="border-b border-divider px-3 py-1.5 last:border-b-0"
          checked={row.checked}
          disabled={all || (row.checked && ticked === 1)}
          onChange={(on) => onChange(withVault(reach, rows, row.id, on))}
        >
          {row.name}
          {!row.open && <Tag text="Not open" />}
          {row.open && openVaults.find((v) => v.id === row.id)?.unlocked === false && <Tag text="Locked" />}
        </Checkbox>
      ))}
      {!all && ticked === 1 && rows.length > 1 && (
        <p data-cv-chat-reach-last="" className="border-t border-divider px-3 py-1.5 text-meta text-ink-muted">
          A chat needs at least one vault.
        </p>
      )}
    </div>
  );
}
