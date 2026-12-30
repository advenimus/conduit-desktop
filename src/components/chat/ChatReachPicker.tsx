import { Checkbox, cx } from "@conduit/design-system";
import { useVaultStore } from "../../stores/vaultStore";
import type { VaultReach } from "../../lib/chatEvents";
import { ALL_OPEN_VAULTS_LABEL, LATER_VAULTS_NOTE, reachRows, withAll, withVault } from "../../lib/chatReach";

function Aside({ text }: { text: string }) {
  return <span className="ml-2 text-meta text-ink-muted">{text}</span>;
}

/**
 * "All open vaults", or the vaults ticked: what a chat can reach, for the message box and the scheduled
 * chat dialog. `framed` draws its own border, for use as a field; a popover is the frame otherwise.
 */
export default function ChatReachPicker({ reach, onChange, className = "w-72", framed = true }: { reach: VaultReach; onChange: (reach: VaultReach) => void; className?: string; framed?: boolean }) {
  const openVaults = useVaultStore((s) => s.openVaults);
  const rows = reachRows(reach, openVaults);
  const all = reach.kind === "all";
  const ticked = rows.filter((r) => r.checked).length;
  return (
    <div data-cv-chat-reach-picker="" className={cx("flex flex-col text-left", framed && "rounded-md border border-line pb-1", className)}>
      <Checkbox
        className="px-3 py-2"
        checked={all}
        onChange={(on) => onChange(withAll(on, openVaults))}
        description={LATER_VAULTS_NOTE}
      >
        <span className="text-ink">{ALL_OPEN_VAULTS_LABEL}</span>
      </Checkbox>
      <div aria-hidden="true" className="mb-1 h-px bg-hairline" />
      {rows.map((row) => (
        <Checkbox
          key={row.id}
          className="px-3 py-1.25"
          checked={row.checked}
          disabled={all || (row.checked && ticked === 1)}
          onChange={(on) => onChange(withVault(reach, rows, row.id, on))}
        >
          <span className="wrap-anywhere">{row.name}</span>
          {!row.open && <Aside text="Not open" />}
          {row.open && openVaults.find((v) => v.id === row.id)?.unlocked === false && <Aside text="Locked" />}
        </Checkbox>
      ))}
      {!all && ticked === 1 && rows.length > 1 && (
        <p data-cv-chat-reach-last="" className="px-3 pt-1 pb-1.5 text-meta text-ink-muted">
          A chat needs at least one vault.
        </p>
      )}
    </div>
  );
}
