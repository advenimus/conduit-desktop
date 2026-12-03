import { Checkbox } from "../ui";
import { useVaultStore } from "../../stores/vaultStore";
import type { ChatProvider, VaultReach } from "../../lib/chatEvents";
import { ALL_OPEN_VAULTS_LABEL, CODEX_REACH_NOTE, LATER_VAULTS_NOTE, REACH_HELD_FOR, reachRows, withAll, withVault } from "../../lib/chatReach";

function Tag({ text }: { text: string }) {
  return <span className="ml-1.5 text-meta text-ink-faint">{text}</span>;
}

/** "All open vaults", or the vaults ticked: what a chat can reach, for New chat and the header chips. */
export default function ChatReachPicker({ reach, provider, onChange }: { reach: VaultReach; provider: ChatProvider; onChange: (reach: VaultReach) => void }) {
  const openVaults = useVaultStore((s) => s.openVaults);
  const rows = reachRows(reach, openVaults);
  const all = reach.kind === "all";
  const held = REACH_HELD_FOR[provider];
  const ticked = rows.filter((r) => r.checked).length;
  return (
    <div data-cv-chat-reach-picker="" className="flex w-72 flex-col rounded border border-card-border text-left">
      <Checkbox
        className="border-b border-divider px-3 py-2"
        checked={all}
        disabled={!held}
        onChange={(on) => onChange(withAll(on, openVaults))}
        description={LATER_VAULTS_NOTE}
      >
        <span className="font-semibold text-ink">{ALL_OPEN_VAULTS_LABEL}</span>
      </Checkbox>
      {!held && <p className="border-b border-divider px-3 py-1.5 text-meta text-ink-muted">{CODEX_REACH_NOTE}</p>}
      {rows.map((row) => (
        <Checkbox
          key={row.id}
          className="border-b border-divider px-3 py-1.5 last:border-b-0"
          checked={row.checked}
          disabled={all || !held || (row.checked && ticked === 1)}
          onChange={(on) => onChange(withVault(reach, rows, row.id, on))}
        >
          {row.name}
          {!row.open && <Tag text="Not open" />}
          {row.open && openVaults.find((v) => v.id === row.id)?.unlocked === false && <Tag text="Locked" />}
        </Checkbox>
      ))}
    </div>
  );
}
